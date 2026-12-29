//! What the user has chosen about the app itself. It has a file of its own, so
//! that nothing about it can get in the way of the notes.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::look::Look;
use crate::storage::write_whole;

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
        fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn write(&self, settings: &Settings) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        write_whole(&self.path, &serde_json::to_vec(settings)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Loaded, Storage};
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
        file.write(&Settings::default()).unwrap();
        assert_eq!(file.read(), Settings::default());
    }
}
