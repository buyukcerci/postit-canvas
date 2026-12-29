//! Export and import: the notes file in a zip file, at a place that the user chooses.

use std::io::{self, Cursor, Read, Write};
use std::path::Path;

use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, UtcOffset, macros::format_description};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::board::{self, BoardFile, Content};
use crate::storage::write_whole;

/// The file in the zip file, with the same name and format as in the data folder.
const NOTES_FILE: &str = "board.json";

/// Far more than anybody writes. It keeps a file from filling the memory.
const MAX_BYTES: u64 = 64 * 1024 * 1024;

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
    if unpack(&bytes).as_ref() != Some(board) {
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

fn unpack(bytes: &[u8]) -> Option<BoardFile> {
    let mut zip = ZipArchive::new(Cursor::new(bytes)).ok()?;
    let mut text = Vec::new();
    let file = zip.by_name(NOTES_FILE).ok()?;
    file.take(MAX_BYTES + 1).read_to_end(&mut text).ok()?;
    match board::read(&text) {
        Content::Good(board) if text.len() as u64 <= MAX_BYTES => Some(board),
        _ => None,
    }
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
}
