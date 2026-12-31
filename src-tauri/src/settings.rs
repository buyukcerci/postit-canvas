//! What the user has chosen about the app itself. It has a file of its own, so
//! that nothing about it can get in the way of the notes.

use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::look::Look;
use crate::storage::{read_file, replace, write_whole};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Without a choice the app follows the system.
    pub look: Option<Look>,
    /// The close button hides the window and the app stays in the tray.
    pub close_to_tray: bool,
    /// The user has been told that the app stays in the tray.
    pub tray_explained: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            look: None,
            close_to_tray: true,
            tray_explained: false,
        }
    }
}

pub struct SettingsFile {
    path: PathBuf,
}

impl SettingsFile {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            path: data_dir.join("settings.json"),
        }
    }

    /// The defaults, when nothing was chosen yet or the file cannot be used.
    pub fn read(&self) -> Settings {
        let content = self.content().unwrap_or(Content::Missing);
        content.settings()
    }

    /// An error means that the file is there and that nobody can say what is in it now.
    fn content(&self) -> io::Result<Content> {
        Ok(match read_file(&self.path)? {
            None => Content::Missing,
            Some(bytes) => serde_json::from_slice(&bytes).map_or(Content::Damaged, Content::Good),
        })
    }

    /// Stores what was chosen now and leaves everything else as the file has it. The page may
    /// not know that: it can be faster than the file, or the file could not be read before.
    pub fn change(&self, change: Map<String, Value>) -> io::Result<Settings> {
        let content = self.content()?;
        let mut all = serde_json::to_value(content.settings())?;
        if let Some(all) = all.as_object_mut() {
            all.extend(change);
        }
        let settings = serde_json::from_value(all)?;
        if let Content::Damaged = content {
            self.set_aside()?;
        }
        self.write(&settings)?;
        Ok(settings)
    }

    /// Somebody may still want to look into a damaged file.
    fn set_aside(&self) -> io::Result<()> {
        let free_name = (1..)
            .map(|count| {
                self.path
                    .with_file_name(format!("settings-damaged-{count}.json"))
            })
            .find(|path| !path.exists())
            .expect("there is always a next number");
        replace(&self.path, &free_name)
    }

    fn write(&self, settings: &Settings) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        write_whole(&self.path, &serde_json::to_vec(settings)?)
    }
}

enum Content {
    Missing,
    Damaged,
    Good(Settings),
}

impl Content {
    fn settings(&self) -> Settings {
        match self {
            Self::Good(settings) => settings.clone(),
            Self::Missing | Self::Damaged => Settings::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Loaded, Storage};
    use serde_json::json;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn choices_are_remembered_and_can_change() {
        let dir = TempDir::new().unwrap();
        let data = dir.path().join("data");
        assert_eq!(SettingsFile::new(&data).read(), Settings::default());
        for (look, close_to_tray) in [(Some(Look::Dark), false), (None, true)] {
            let settings = Settings {
                look,
                close_to_tray,
                tray_explained: true,
            };
            SettingsFile::new(&data).write(&settings).unwrap();
            assert_eq!(SettingsFile::new(&data).read(), settings);
        }
    }

    #[test]
    fn what_is_missing_in_the_file_has_its_default() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("settings.json"), br#"{"look":"dark"}"#).unwrap();
        let expected = Settings {
            look: Some(Look::Dark),
            ..Settings::default()
        };
        assert_eq!(SettingsFile::new(dir.path()).read(), expected);
        assert!(expected.close_to_tray);
    }

    #[test]
    fn a_damaged_file_means_the_defaults_and_does_not_touch_the_notes() {
        let dir = TempDir::new().unwrap();
        let file = SettingsFile::new(dir.path());
        for damaged in ["{ broken", r#"{"closeToTray":"maybe"}"#, "[]", ""] {
            fs::write(dir.path().join("settings.json"), damaged).unwrap();
            assert_eq!(file.read(), Settings::default(), "{damaged}");
        }
        let first_start = Loaded::Ready {
            board: None,
            notice: None,
        };
        assert_eq!(Storage::new(dir.path().into()).load(), first_start);
    }

    fn change(json: Value) -> Map<String, Value> {
        json.as_object().unwrap().clone()
    }

    #[test]
    fn a_change_leaves_the_other_choices_alone() {
        let dir = TempDir::new().unwrap();
        let file = SettingsFile::new(&dir.path().join("data"));
        file.change(change(json!({ "closeToTray": false })))
            .unwrap();
        file.change(change(json!({ "look": "dark" }))).unwrap();
        let expected = Settings {
            look: Some(Look::Dark),
            close_to_tray: false,
            tray_explained: false,
        };
        assert_eq!(file.read(), expected);
        assert!(file.change(change(json!({ "look": "blue" }))).is_err());
        assert_eq!(file.read(), expected);
        assert!(
            file.change(change(json!({ "look": null })))
                .unwrap()
                .look
                .is_none()
        );
    }

    #[test]
    fn a_damaged_file_is_kept_when_something_is_chosen() {
        let dir = TempDir::new().unwrap();
        let file = SettingsFile::new(dir.path());
        for (count, damaged) in [(1, "{ broken"), (2, "")] {
            fs::write(dir.path().join("settings.json"), damaged).unwrap();
            file.change(change(json!({ "closeToTray": false })))
                .unwrap();
            assert!(!file.read().close_to_tray);
            let kept = dir.path().join(format!("settings-damaged-{count}.json"));
            assert_eq!(fs::read_to_string(kept).unwrap(), damaged);
        }
    }

    #[test]
    fn a_file_that_cannot_be_read_is_not_written_over() {
        let dir = TempDir::new().unwrap();
        // Reading a folder fails like a file that another program keeps to itself.
        let path = dir.path().join("settings.json");
        fs::create_dir(&path).unwrap();
        let file = SettingsFile::new(dir.path());
        assert_eq!(file.read(), Settings::default());
        assert!(
            file.change(change(json!({ "closeToTray": false })))
                .is_err()
        );
        assert!(path.is_dir());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_is_in_use_for_a_moment_is_read_a_moment_later() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = TempDir::new().unwrap();
        let file = SettingsFile::new(dir.path());
        let chosen = file
            .change(change(json!({ "closeToTray": false })))
            .unwrap();
        let path = dir.path().join("settings.json");
        let in_use = fs::File::options()
            .read(true)
            .share_mode(0)
            .open(path)
            .unwrap();
        let other = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(60));
            drop(in_use);
        });
        assert_eq!(file.read(), chosen);
        other.join().unwrap();
    }
}
