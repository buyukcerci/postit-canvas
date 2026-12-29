//! The notes file: its format and the check that a file is whole.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

/// Raise this when an older app could no longer read the file or would lose
/// something by saving it. An app never overwrites a file with a higher version.
pub const FORMAT_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFile {
    pub version: u32,
    pub notes: Vec<Note>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub title: String,
    pub body: String,
    pub tags: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, PartialEq)]
pub enum Content {
    Good(BoardFile),
    /// Written by a newer version of the app.
    Newer,
    Damaged,
}

#[derive(Deserialize)]
struct Header {
    version: u64,
}

pub fn read(bytes: &[u8]) -> Content {
    match serde_json::from_slice::<Header>(bytes) {
        Ok(header) if header.version > u64::from(FORMAT_VERSION) => return Content::Newer,
        Ok(header) if header.version == 0 => return Content::Damaged,
        Ok(_) => {}
        Err(_) => return Content::Damaged,
    }
    match serde_json::from_slice::<BoardFile>(bytes) {
        Ok(board) if has_unique_ids(&board) => Content::Good(board),
        _ => Content::Damaged,
    }
}

fn has_unique_ids(board: &BoardFile) -> bool {
    let mut seen = HashSet::new();
    board.notes.iter().all(|note| seen.insert(&note.id))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn board(titles: &[&str]) -> BoardFile {
        let notes = titles.iter().enumerate().map(|(index, title)| Note {
            id: format!("note-{index}"),
            x: index as f64 * 10.5,
            y: -3.0,
            title: title.to_string(),
            body: "çok güzel\nline two".into(),
            tags: vec!["home".into()],
            created_at: 1,
            updated_at: 2,
        });
        BoardFile {
            version: FORMAT_VERSION,
            notes: notes.collect(),
        }
    }

    fn json(board: &BoardFile) -> Vec<u8> {
        serde_json::to_vec(board).unwrap()
    }

    #[test]
    fn a_written_board_reads_back_the_same() {
        let board = board(&["a", "b"]);
        assert_eq!(read(&json(&board)), Content::Good(board));
    }

    #[test]
    fn a_cut_off_file_is_damaged_wherever_it_ends() {
        let bytes = json(&board(&["a"]));
        for end in 0..bytes.len() {
            assert_eq!(read(&bytes[..end]), Content::Damaged, "cut at {end}");
        }
    }

    #[test]
    fn valid_json_that_is_not_a_board_is_damaged() {
        for text in [
            "null",
            "[]",
            "{}",
            r#"{"version":1}"#,
            r#"{"version":0,"notes":[]}"#,
            r#"{"version":1,"notes":[{"id":"a"}]}"#,
        ] {
            assert_eq!(read(text.as_bytes()), Content::Damaged, "{text}");
        }
        assert_eq!(read(&[0; 64]), Content::Damaged);
    }

    #[test]
    fn two_notes_with_one_id_are_damaged() {
        let mut board = board(&["a", "b"]);
        board.notes[1].id = board.notes[0].id.clone();
        assert_eq!(read(&json(&board)), Content::Damaged);
    }

    #[test]
    fn a_higher_version_is_newer_whatever_else_is_in_the_file() {
        let text = r#"{"version":2,"cards":{"shape":"unknown"}}"#;
        assert_eq!(read(text.as_bytes()), Content::Newer);
    }
}
