//! The light or dark look. It has a file of its own, so that nothing about it
//! can get in the way of the notes.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Theme;
use tauri::window::Color;

use crate::storage::write_whole;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Look {
    Light,
    Dark,
}

impl Look {
    pub fn theme(self) -> Theme {
        match self {
            Look::Light => Theme::Light,
            Look::Dark => Theme::Dark,
        }
    }

    /// What the window shows before the page is there: --canvas in src/styles.css.
    pub fn background(self) -> Color {
        match self {
            Look::Light => Color(0xf4, 0xf2, 0xed, 0xff),
            Look::Dark => Color(0x1f, 0x1e, 0x1b, 0xff),
        }
    }
}

impl From<Theme> for Look {
    fn from(theme: Theme) -> Self {
        match theme {
            Theme::Dark => Look::Dark,
            _ => Look::Light,
        }
    }
}

pub struct LookFile {
    path: PathBuf,
}

#[derive(Serialize, Deserialize)]
struct Settings {
    look: Look,
}

impl LookFile {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            path: data_dir.join("settings.json"),
        }
    }

    /// Nothing, when the user has not chosen yet or the file cannot be used.
    pub fn read(&self) -> Option<Look> {
        let bytes = fs::read(&self.path).ok()?;
        let settings: Settings = serde_json::from_slice(&bytes).ok()?;
        Some(settings.look)
    }

    pub fn write(&self, look: Look) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        write_whole(&self.path, &serde_json::to_vec(&Settings { look })?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{Loaded, Storage};
    use tempfile::TempDir;

    #[test]
    fn a_choice_is_remembered_and_can_change() {
        let dir = TempDir::new().unwrap();
        let data = dir.path().join("data");
        assert_eq!(LookFile::new(&data).read(), None);
        for look in [Look::Dark, Look::Light] {
            LookFile::new(&data).write(look).unwrap();
            assert_eq!(LookFile::new(&data).read(), Some(look));
        }
    }

    #[test]
    fn a_damaged_settings_file_means_no_choice_and_does_not_touch_the_notes() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("settings.json"), b"{ broken").unwrap();
        let file = LookFile::new(dir.path());
        assert_eq!(file.read(), None);
        let first_start = Loaded::Ready {
            board: None,
            notice: None,
        };
        assert_eq!(Storage::new(dir.path().into()).load(), first_start);
        file.write(Look::Dark).unwrap();
        assert_eq!(file.read(), Some(Look::Dark));
    }

    #[test]
    fn the_window_and_the_page_have_the_same_background() {
        let hex = |look: Look| {
            let Color(red, green, blue, _) = look.background();
            format!("#{red:02x}{green:02x}{blue:02x}")
        };
        let line = format!(
            "--canvas: light-dark({}, {});",
            hex(Look::Light),
            hex(Look::Dark)
        );
        assert!(include_str!("../../src/styles.css").contains(&line));
    }
}
