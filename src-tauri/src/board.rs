//! The notes file: its format and the check that a file is whole.

use std::collections::HashSet;
use std::num::NonZeroU32;

use serde::{Deserialize, Deserializer, Serialize};

use crate::photos::PhotoName;

/// Raise this when an older app could no longer read the file or would lose
/// something by saving it. An app never overwrites a file with a higher version.
///
/// - 1: the first one, written by app 0.1.0.
/// - 2: arrows can be attached to a side of a note.
/// - 3: photos.
pub const FORMAT_VERSION: u32 = 3;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFile {
    pub version: u32,
    pub notes: Vec<Note>,
    pub groups: Vec<Group>,
    pub arrows: Vec<Arrow>,
    pub deleted: Vec<DeletedNote>,
    #[serde(default)]
    pub photos: Vec<Photo>,
    #[serde(default)]
    pub deleted_photos: Vec<DeletedPhoto>,
}

impl BoardFile {
    /// The files that the photos on the canvas and in "Recently deleted" need.
    pub fn photo_names(&self) -> HashSet<PhotoName> {
        let deleted = self.deleted_photos.iter().map(|entry| &entry.photo);
        self.photos
            .iter()
            .chain(deleted)
            .filter_map(|photo| PhotoName::parse(&photo.file))
            .collect()
    }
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
#[serde(rename_all = "camelCase")]
pub struct Arrow {
    pub id: String,
    pub from: String,
    pub to: String,
    pub directed: bool,
    #[serde(default, deserialize_with = "known_side")]
    pub from_side: Option<Side>,
    #[serde(default, deserialize_with = "known_side")]
    pub to_side: Option<Side>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Top,
    Right,
    Bottom,
    Left,
}

/// Anything else than a side means that the app chooses one. A wrong value here
/// is no reason to call the whole file damaged.
fn known_side<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Side>, D::Error> {
    let value = serde_json::Value::deserialize(from)?;
    Ok(serde_json::from_value(value).ok())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedNote {
    pub note: Note,
    pub deleted_at: i64,
    pub arrows: Vec<Arrow>,
}

/// A photo on the canvas. The picture itself is a file in the folder with the photos.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Photo {
    pub id: String,
    /// The place on the canvas, or the way from the corner of the note that it sticks to.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    /// The name of the picture file. A wrong one is like that of a missing file.
    pub file: String,
    /// The size of the picture as it is seen, after any turning that the file asks for.
    pub pixel_width: NonZeroU32,
    pub pixel_height: NonZeroU32,
    pub title: String,
    /// Always empty for a photo on a note, which is in the group of the note.
    pub group_id: Option<String>,
    pub note_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedPhoto {
    pub photo: Photo,
    pub deleted_at: i64,
    pub arrows: Vec<Arrow>,
    /// Where it was on the canvas, for the time when its note is gone.
    pub place: Place,
    /// It was deleted together with its note and comes back with it.
    pub with_note: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub x: f64,
    pub y: f64,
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

/// Reads this and every older version. The board always has the current one.
pub fn read(bytes: &[u8]) -> Content {
    match serde_json::from_slice::<Header>(bytes) {
        Ok(header) if header.version > u64::from(FORMAT_VERSION) => return Content::Newer,
        Ok(header) if header.version == 0 => return Content::Damaged,
        Ok(_) => {}
        Err(_) => return Content::Damaged,
    }
    match serde_json::from_slice::<BoardFile>(bytes) {
        Ok(board) if has_unique_ids(&board) => Content::Good(BoardFile {
            version: FORMAT_VERSION,
            ..board
        }),
        _ => Content::Damaged,
    }
}

/// Whether an app before this one has written the file.
pub fn is_older(bytes: &[u8]) -> bool {
    serde_json::from_slice::<Header>(bytes)
        .is_ok_and(|header| header.version < u64::from(FORMAT_VERSION))
}

fn has_unique_ids(board: &BoardFile) -> bool {
    let mut seen = HashSet::new();
    let deleted = board.deleted.iter().map(|entry| &entry.note);
    let deleted_photos = board.deleted_photos.iter().map(|entry| &entry.photo);
    board
        .notes
        .iter()
        .chain(deleted)
        .map(|note| &note.id)
        .chain(board.groups.iter().map(|group| &group.id))
        .chain(board.arrows.iter().map(|arrow| &arrow.id))
        .chain(
            board
                .photos
                .iter()
                .chain(deleted_photos)
                .map(|photo| &photo.id),
        )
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
            photos: vec![],
            deleted_photos: vec![],
        }
    }

    pub fn photo(id: &str, file: &str) -> Photo {
        Photo {
            id: id.into(),
            x: 5.0,
            y: 6.5,
            width: 240.0,
            file: file.into(),
            pixel_width: NonZeroU32::new(4000).unwrap(),
            pixel_height: NonZeroU32::new(3000).unwrap(),
            title: "çiçek".into(),
            group_id: None,
            note_id: None,
            created_at: 1,
        }
    }

    pub fn deleted_photo(id: &str, file: &str) -> DeletedPhoto {
        DeletedPhoto {
            photo: photo(id, file),
            deleted_at: 3,
            arrows: vec![],
            place: Place { x: 5.0, y: 6.5 },
            with_note: false,
        }
    }

    /// A board with these files in its photos.
    pub fn board_with(photos: &[&str], deleted: &[&str]) -> BoardFile {
        let photos = photos.iter().enumerate();
        let deleted = deleted.iter().enumerate();
        BoardFile {
            photos: photos
                .map(|(index, file)| photo(&format!("photo-{index}"), file))
                .collect(),
            deleted_photos: deleted
                .map(|(index, file)| deleted_photo(&format!("gone-{index}"), file))
                .collect(),
            ..board(&["a"])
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

    #[test]
    fn files_of_older_versions_open_with_everything_in_them() {
        use serde_json::Value;
        let v1 = include_str!("../../src/storage/sample-board-v1.json");
        let v2 = include_str!("../../src/storage/sample-board-v2.json");
        for text in [v1, v2] {
            assert!(is_older(text.as_bytes()));
            let Content::Good(board) = read(text.as_bytes()) else {
                panic!("the old sample is not a good board");
            };
            let mut old: Value = serde_json::from_str(text).unwrap();
            old["version"] = 3.into();
            old["photos"] = Value::Array(vec![]);
            old["deletedPhotos"] = Value::Array(vec![]);
            for path in ["/arrows/0", "/deleted/0/arrows/0"] {
                let arrow = old.pointer_mut(path).unwrap().as_object_mut().unwrap();
                arrow.entry("fromSide").or_insert(Value::Null);
                arrow.entry("toSide").or_insert(Value::Null);
            }
            assert_eq!(
                as_floats(serde_json::to_value(board).unwrap()),
                as_floats(old)
            );
        }
    }

    #[test]
    fn the_files_of_all_photos_are_known_and_a_wrong_name_is_no_damage() {
        let [first, second] = ["a", "b"].map(|digit| format!("{}.png", digit.repeat(64)));
        let board = board_with(&[&first, &first, "../board.json"], &[&second]);
        assert_eq!(read(&json(&board)), Content::Good(board.clone()));
        let expected = [first, second].map(|name| PhotoName::parse(&name).unwrap());
        assert_eq!(board.photo_names(), HashSet::from(expected));
    }

    #[test]
    fn an_unknown_side_of_an_arrow_is_left_to_the_app() {
        let text = include_str!("../../src/storage/sample-board.json");
        for value in ["\"middle\"", "\"\"", "7", "null", "{\"x\":[1]}", "[]"] {
            let changed = text.replace("\"right\"", value);
            assert_ne!(changed, text);
            let Content::Good(board) = read(changed.as_bytes()) else {
                panic!("{value} makes the file damaged");
            };
            assert_eq!(board.arrows[0].from_side, None, "{value}");
            assert_eq!(board.arrows[0].to_side, Some(Side::Top));
        }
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

        for (photos, deleted) in [(&["a", "a"][..], &[][..]), (&["a"], &["a"])] {
            let mut board = board_with(photos, deleted);
            assert!(matches!(read(&json(&board)), Content::Good(_)));
            for photo in &mut board.photos {
                photo.id = "same".into();
            }
            for entry in &mut board.deleted_photos {
                entry.photo.id = "same".into();
            }
            assert_eq!(read(&json(&board)), Content::Damaged);
        }
    }

    #[test]
    fn a_higher_version_is_newer_whatever_else_is_in_the_file() {
        let text = r#"{"version":4,"cards":{"shape":"unknown"}}"#;
        assert_eq!(read(text.as_bytes()), Content::Newer);
    }
}
