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
    pub groups: Vec<Group>,
    pub arrows: Vec<Arrow>,
    pub deleted: Vec<DeletedNote>,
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
    pub group_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub collapsed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Arrow {
    pub id: String,
    pub from: String,
    pub to: String,
    pub directed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedNote {
    pub note: Note,
    pub deleted_at: i64,
    pub arrows: Vec<Arrow>,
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
    let deleted = board.deleted.iter().map(|entry| &entry.note);
    board
        .notes
        .iter()
        .chain(deleted)
        .map(|note| &note.id)
        .chain(board.groups.iter().map(|group| &group.id))
        .chain(board.arrows.iter().map(|arrow| &arrow.id))
        .all(|id| seen.insert(id))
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
            group_id: None,
            created_at: 1,
            updated_at: 2,
        });
        BoardFile {
            version: FORMAT_VERSION,
            notes: notes.collect(),
            groups: vec![],
            arrows: vec![],
            deleted: vec![],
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

    /// The page has a test with the same file, so both sides agree on the format.
    #[test]
    fn the_sample_file_goes_through_the_app_unchanged() {
        let text = include_str!("../../src/storage/sample-board.json");
        let Content::Good(board) = read(text.as_bytes()) else {
            panic!("the sample is not a good board");
        };
        let sample: serde_json::Value = serde_json::from_str(text).unwrap();
        // JSON makes no difference between 40 and 40.0, but these values do.
        let written = as_floats(serde_json::to_value(board).unwrap());
        assert_eq!(written, as_floats(sample));
    }

    fn as_floats(value: serde_json::Value) -> serde_json::Value {
        use serde_json::Value;
        match value {
            Value::Number(number) => Value::from(number.as_f64()),
            Value::Array(items) => items.into_iter().map(as_floats).collect(),
            Value::Object(fields) => fields
                .into_iter()
                .map(|(key, value)| (key, as_floats(value)))
                .collect(),
            other => other,
        }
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
            r#"{"version":0,"notes":[],"groups":[],"arrows":[],"deleted":[]}"#,
            r#"{"version":1,"notes":[{"id":"a"}],"groups":[],"arrows":[],"deleted":[]}"#,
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

        let note = board.notes.pop().unwrap();
        board.deleted.push(DeletedNote {
            note,
            deleted_at: 3,
            arrows: vec![],
        });
        assert_eq!(read(&json(&board)), Content::Damaged);
    }

    #[test]
    fn a_higher_version_is_newer_whatever_else_is_in_the_file() {
        let text = r#"{"version":2,"cards":{"shape":"unknown"}}"#;
        assert_eq!(read(text.as_bytes()), Content::Newer);
    }
}
