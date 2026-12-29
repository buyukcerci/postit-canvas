//! The light or dark look, for the parts of the window outside the page.

use serde::{Deserialize, Serialize};
use tauri::Theme;
use tauri::window::Color;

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

#[cfg(test)]
mod tests {
    use super::*;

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
