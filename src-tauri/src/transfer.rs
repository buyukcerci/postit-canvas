//! Export and import: the notes file in a zip file, at a place that the user chooses.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Cursor, Read, Write};
use std::path::Path;

use serde::Serialize;
use serde::de::IgnoredAny;
use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, UtcOffset, macros::format_description};
use zip::result::ZipError;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::board::{self, BoardFile, Content};
use crate::storage::{copy_time, unix_millis, write_whole};

/// The file in the zip file, with the same name and format as in the data folder.
const NOTES_FILE: &str = "board.json";

/// Far more than anybody writes. It keeps a file from filling the memory.
const MAX_BYTES: u64 = 64 * 1024 * 1024;

/// What is in a file that the user wants to import.
#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Import {
    Ready {
        board: BoardFile,
        /// In milliseconds since 1970.
        saved_at: Option<i64>,
    },
    /// Written by a newer version of the app.
    Newer,
    Damaged,
    /// Not a file of this app.
    Foreign,
    TooLarge,
    Unreadable {
        message: String,
    },
}

/// The date is the one on the clock of the user, who sees it.
pub fn suggested_name(now: OffsetDateTime) -> String {
    let date = now
        .format(format_description!("[year]-[month]-[day]"))
        .expect("every date has these parts");
    format!("Postit Canvas {date}.zip")
}

pub fn local_time(utc_offset_minutes: i32) -> OffsetDateTime {
    let offset = UtcOffset::from_whole_seconds(utc_offset_minutes.saturating_mul(60));
    OffsetDateTime::now_utc().to_offset(offset.unwrap_or(UtcOffset::UTC))
}

/// Writes the zip file. When that fails, a file that was there before is still whole.
pub fn export(board: &BoardFile, path: &Path, now: OffsetDateTime) -> Result<(), String> {
    let bytes = pack(board, now).map_err(|error| error.to_string())?;
    // An export that cannot be imported would be found out when it is too late.
    if !matches!(read(&bytes), Import::Ready { board: read, .. } if read == *board) {
        return Err("the notes are too large, or two items have the same id".into());
    }
    write_whole(path, &bytes).map_err(|error| format!("{}: {error}", path.display()))
}

fn pack(board: &BoardFile, now: OffsetDateTime) -> io::Result<Vec<u8>> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let mut options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    // A zip file has local times, without the time zone. The comment has the exact time.
    if let Ok(time) = zip::DateTime::from_date_and_time(
        now.year().try_into().unwrap_or(0),
        now.month().into(),
        now.day(),
        now.hour(),
        now.minute(),
        now.second(),
    ) {
        options = options.last_modified_time(time);
    }
    zip.start_file(NOTES_FILE, options)?;
    zip.write_all(&serde_json::to_vec(board)?)?;
    let saved = now.to_offset(UtcOffset::UTC).format(&Rfc3339);
    zip.set_comment(format!("Postit Canvas {}", saved.unwrap_or_default()))?;
    Ok(zip.finish()?.into_inner())
}

/// Reads an exported zip file or a plain notes file. Nothing is written anywhere.
pub fn open(path: &Path) -> Import {
    let mut bytes = Vec::new();
    let modified = File::open(path).and_then(|file| {
        let modified = file.metadata()?.modified();
        file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
        Ok(modified.ok())
    });
    let modified = match modified {
        Ok(modified) => modified.map(OffsetDateTime::from),
        Err(error) => {
            return Import::Unreadable {
                message: error.to_string(),
            };
        }
    };
    match read(&bytes) {
        // Only an export knows by itself when it was saved. An older copy has it in its name.
        Import::Ready {
            board,
            saved_at: None,
        } => {
            let name = path.file_name().and_then(|name| name.to_str());
            let saved_at = name.and_then(copy_time).or(modified).map(unix_millis);
            Import::Ready { board, saved_at }
        }
        import => import,
    }
}

fn read(bytes: &[u8]) -> Import {
    if bytes.len() as u64 > MAX_BYTES {
        return Import::TooLarge;
    }
    // Every zip file starts with this, whatever its name is.
    if !bytes.starts_with(b"PK") {
        return read_notes(bytes, None);
    }
    let Ok(mut zip) = ZipArchive::new(Cursor::new(bytes)) else {
        return Import::Damaged;
    };
    let saved_at = export_time(zip.comment());
    let file = match zip.by_name(NOTES_FILE) {
        Ok(file) => file,
        Err(ZipError::FileNotFound) => return Import::Foreign,
        Err(_) => return Import::Damaged,
    };
    let mut text = Vec::new();
    // The size that the zip file gives for the content can be wrong, so it does not count.
    match file.take(MAX_BYTES + 1).read_to_end(&mut text) {
        Ok(size) if size as u64 > MAX_BYTES => Import::TooLarge,
        Ok(_) => read_notes(&text, saved_at),
        Err(_) => Import::Damaged,
    }
}

fn read_notes(text: &[u8], saved_at: Option<i64>) -> Import {
    match board::read(text) {
        Content::Good(board) => Import::Ready { board, saved_at },
        Content::Newer => Import::Newer,
        Content::Damaged if looks_like_notes(text) => Import::Damaged,
        Content::Damaged => Import::Foreign,
    }
}

/// Tells a damaged notes file from a file that never was one.
fn looks_like_notes(text: &[u8]) -> bool {
    match serde_json::from_slice::<HashMap<String, IgnoredAny>>(text) {
        Ok(fields) => fields.contains_key("version") && fields.contains_key("notes"),
        // Cut off, for example. The app always writes the version first.
        Err(_) => {
            let start = text.iter().filter(|byte| !byte.is_ascii_whitespace());
            start.take(11).eq(br#"{"version":"#)
        }
    }
}

/// The time in the comment that `pack` has written.
fn export_time(comment: &[u8]) -> Option<i64> {
    let time = str::from_utf8(comment).ok()?.rsplit(' ').next()?;
    let time = OffsetDateTime::parse(time, &Rfc3339).ok()?;
    Some(unix_millis(time))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::tests::board;
    use std::fs;
    use tempfile::TempDir;
    use time::macros::datetime;

    const NOW: OffsetDateTime = datetime!(2026-12-29 01:30:10 +3);

    fn sample() -> BoardFile {
        let text = include_str!("../../src/storage/sample-board.json");
        let Content::Good(board) = board::read(text.as_bytes()) else {
            panic!("the sample is not a good board");
        };
        board
    }

    #[test]
    fn the_suggested_name_has_the_date_on_the_clock_of_the_user() {
        assert_eq!(suggested_name(NOW), "Postit Canvas 2026-12-29.zip");
        assert_eq!(
            local_time(180).offset(),
            UtcOffset::from_hms(3, 0, 0).unwrap()
        );
        assert_eq!(local_time(i32::MAX).offset(), UtcOffset::UTC);
    }

    #[test]
    fn an_export_holds_the_whole_board_and_nothing_else() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("Postit Canvas.zip");
        export(&sample(), &path, NOW).unwrap();

        let mut zip = ZipArchive::new(fs::File::open(&path).unwrap()).unwrap();
        assert_eq!(zip.len(), 1);
        let mut text = Vec::new();
        zip.by_name("board.json")
            .unwrap()
            .read_to_end(&mut text)
            .unwrap();
        assert_eq!(text, serde_json::to_vec(&sample()).unwrap());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn an_export_that_fails_leaves_the_older_file_and_nothing_half_written() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("notes.zip");
        export(&sample(), &path, NOW).unwrap();
        let older = fs::read(&path).unwrap();

        // A folder in the place of the temporary file: writing is not possible.
        let blocked = dir.path().join("notes.zip.unfinished");
        fs::create_dir(&blocked).unwrap();
        let problem = export(&board(&["new"]), &path, NOW).unwrap_err();
        assert!(problem.contains("notes.zip"), "{problem}");
        assert_eq!(fs::read(&path).unwrap(), older);
        fs::remove_dir(&blocked).unwrap();

        // The new file is written, but cannot take the place of what is there.
        let taken = dir.path().join("taken.zip");
        fs::create_dir(&taken).unwrap();
        fs::write(taken.join("inside"), "x").unwrap();
        assert!(export(&board(&["new"]), &taken, NOW).is_err());
        let mut names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        names.sort();
        assert_eq!(names, ["notes.zip", "taken.zip"]);

        export(&board(&["new"]), &path, NOW).unwrap();
        assert_ne!(fs::read(&path).unwrap(), older);
    }

    #[test]
    fn notes_at_places_with_many_digits_are_exported_as_they_are() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("notes.zip");
        let mut places = board(&["a"]);
        for step in 1..=1000 {
            let step = f64::from(step);
            places.notes[0].x = step * 0.1 + 0.2;
            places.notes[0].y = -1e5 / (step + 0.7);
            assert_eq!(export(&places, &path, NOW), Ok(()), "{:?}", places.notes);
        }
    }

    #[test]
    fn a_board_that_could_not_be_imported_is_not_exported() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("notes.zip");
        let mut twice = board(&["a", "b"]);
        twice.notes[1].id = twice.notes[0].id.clone();
        assert!(export(&twice, &path, NOW).is_err());
        assert!(!path.exists());
    }

    fn zip_with(name: &str, content: &[u8]) -> Vec<u8> {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(content).unwrap();
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn an_export_comes_back_whole_and_with_its_time() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("renamed by the user.zip");
        export(&sample(), &path, NOW).unwrap();
        assert_eq!(
            open(&path),
            Import::Ready {
                board: sample(),
                saved_at: Some(unix_millis(NOW))
            }
        );
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn plain_files_and_older_copies_of_both_versions_can_be_imported() {
        let dir = TempDir::new().unwrap();
        let v1 = include_bytes!("../../src/storage/sample-board-v1.json");
        let v2 = include_bytes!("../../src/storage/sample-board.json");
        let copy_time = unix_millis(datetime!(2026-12-01 08:15:30.250 UTC));
        let modified = datetime!(2026-11-11 11:11 UTC);
        for (content, arrows) in [(&v1[..], None), (&v2[..], Some(board::Side::Right))] {
            for (name, time) in [
                ("board.json", unix_millis(modified)),
                ("board-2026-12-01T08-15-30-250Z.json", copy_time),
                ("before-import-2026-12-01T08-15-30-250Z.json", copy_time),
            ] {
                let path = dir.path().join(name);
                fs::write(&path, content).unwrap();
                let file = File::options().write(true).open(&path).unwrap();
                file.set_modified(modified.into()).unwrap();
                drop(file);
                let Import::Ready { board, saved_at } = open(&path) else {
                    panic!("{name} cannot be imported");
                };
                assert_eq!(saved_at, Some(time));
                assert_eq!(board.version, 2);
                assert_eq!(board.notes.len(), 2);
                assert_eq!(board.arrows[0].from_side, arrows);
            }
        }
        // Packed by the user, without the time of an export.
        let Import::Ready { board, saved_at } = read(&zip_with("board.json", v1)) else {
            panic!("the zip file cannot be imported");
        };
        assert_eq!((board.notes.len(), saved_at), (2, None));
    }

    #[test]
    fn a_damaged_file_is_told_from_one_of_another_program() {
        let notes = serde_json::to_vec(&sample()).unwrap();
        let export = pack(&sample(), NOW).unwrap();
        let mut flipped = export.clone();
        flipped[60] ^= 0xff;
        let pretty = include_bytes!("../../src/storage/sample-board.json");
        for damaged in [
            &notes[..notes.len() / 2],
            &pretty[..200],
            br#"{"version":2,"notes":[{"id":"a"}],"groups":[],"arrows":[],"deleted":[]}"#,
            &export[..export.len() / 2],
            &flipped,
            &zip_with("board.json", &notes[..notes.len() - 1]),
        ] {
            assert_eq!(read(damaged), Import::Damaged);
        }
        for foreign in [
            &b""[..],
            b"Dear diary",
            b"[1, 2]",
            br#"{"name":"some-package","version":"1.0.0"}"#,
            &zip_with("notes.txt", b"hello"),
            &zip_with("other/board.json", &notes),
            &zip_with("board.json", b"\x89PNG"),
        ] {
            assert_eq!(read(foreign), Import::Foreign);
        }
    }

    #[test]
    fn a_file_of_a_newer_version_is_called_that() {
        let newer = br#"{"version":3,"cards":[]}"#;
        assert_eq!(read(newer), Import::Newer);
        assert_eq!(read(&zip_with("board.json", newer)), Import::Newer);
    }

    #[test]
    fn a_small_zip_file_cannot_fill_the_memory() {
        let mut huge = br#"{"version":2,"notes":[],"groups":[],"arrows":[],"deleted":[]}"#.to_vec();
        huge.resize(MAX_BYTES as usize + 1, b' ');
        assert_eq!(read(&huge), Import::TooLarge);
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file("board.json", options).unwrap();
        zip.write_all(&huge).unwrap();
        let mut packed = zip.finish().unwrap().into_inner();
        assert!(packed.len() < 1024 * 1024);
        assert_eq!(read(&packed), Import::TooLarge);

        // The same with a wrong size in the list at the end of the zip file.
        let entry = packed
            .windows(4)
            .rposition(|four| four == b"PK\x01\x02")
            .unwrap();
        packed[entry + 24..entry + 28].copy_from_slice(&100u32.to_le_bytes());
        assert!(!matches!(read(&packed), Import::Ready { .. }));
    }

    #[test]
    fn a_file_that_cannot_be_read_gives_the_reason() {
        let dir = TempDir::new().unwrap();
        for path in [dir.path().join("gone.zip"), dir.path().to_path_buf()] {
            assert!(matches!(open(&path), Import::Unreadable { message } if !message.is_empty()));
        }
    }
}
