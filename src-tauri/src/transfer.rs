//! Export and import: the notes file and the photos in a zip file, at a place that the user chooses.

use std::cell::Cell;
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufReader, BufWriter, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::rc::Rc;

use serde::Serialize;
use serde::de::IgnoredAny;
use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, UtcOffset, macros::format_description};
use zip::result::ZipError;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::board::{self, BoardFile, Content};
use crate::photos::{PhotoName, PhotoStore};
use crate::picture;
use crate::storage::{copy_time, unix_millis, write_whole_with};

/// The file in the zip file, with the same name and format as in the data folder.
const NOTES_FILE: &str = "board.json";

/// The folder in the zip file with the photos, each with the same name as in the data folder.
const PHOTOS_FOLDER: &str = "photos";

/// Far more than anybody writes. It keeps a file from filling the memory.
const MAX_BYTES: u64 = 64 * 1024 * 1024;

/// What may be read to find out what is in a zip file. All of it is in the memory at once.
/// Notes of the largest size have room for fewer photos than this has.
const MAX_DIRECTORY_BYTES: u64 = 32 * 1024 * 1024;

/// All photos of a zip file together may be this many times as large as the file, and a bit
/// more for small ones. In an export they are as large as in the file; this keeps one that
/// was made to do harm from filling the disk.
const MAX_GROWTH: u64 = 2;
const SMALL_FILE: u64 = 64 * 1024 * 1024;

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
        /// The names of the photos that are neither in the file nor here.
        missing: Vec<String>,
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

/// Writes the zip file. When that fails, a file that was there before is still whole. Gives
/// the names of the photos that are not in it, because their files are missing or damaged.
pub fn export(
    board: &BoardFile,
    photos: &PhotoStore,
    path: &Path,
    now: OffsetDateTime,
) -> Result<Vec<String>, String> {
    let written = write_whole_with(path, |file| {
        let missing = pack(board, photos, file, now)?;
        // An export that cannot be imported would be found out when it is too late.
        if !is_complete(board, file, &missing) {
            let problem = "the notes are too large, or two items have the same id";
            return Err(io::Error::other(problem));
        }
        Ok(missing)
    });
    written
        .map(names_of)
        .map_err(|error| format!("{}: {error}", path.display()))
}

/// Whether an import would find all of the board and its photos in the file.
fn is_complete(board: &BoardFile, file: &mut File, missing: &[PhotoName]) -> bool {
    let Ok(Source {
        board: read,
        zip: Some(mut zip),
        ..
    }) = read(file)
    else {
        return false;
    };
    let names = board.photo_names();
    let mut wanted = names.iter().filter(|name| !missing.contains(name));
    read == *board && wanted.all(|name| zip.by_name(&place_in_zip(name)).is_ok())
}

fn place_in_zip(name: &PhotoName) -> String {
    format!("{PHOTOS_FOLDER}/{}", name.as_str())
}

fn names_of(photos: Vec<PhotoName>) -> Vec<String> {
    photos.iter().map(|name| name.as_str().into()).collect()
}

fn sorted_names(board: &BoardFile) -> Vec<PhotoName> {
    let mut names: Vec<_> = board.photo_names().into_iter().collect();
    names.sort_by(|a, b| a.as_str().cmp(b.as_str()));
    names
}

fn pack(
    board: &BoardFile,
    photos: &PhotoStore,
    file: &mut File,
    now: OffsetDateTime,
) -> io::Result<Vec<PhotoName>> {
    let mut zip = ZipWriter::new(BufWriter::new(file));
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

    // Pictures are packed already. Each of them is far below the size that needs a longer header.
    let options = options.compression_method(CompressionMethod::Stored);
    let mut missing = Vec::new();
    for name in sorted_names(board) {
        zip.start_file(place_in_zip(&name), options)?;
        if !photos.copy_to(&name, &mut zip)? {
            zip.abort_file()?;
            missing.push(name);
        }
    }
    let saved = now.to_offset(UtcOffset::UTC).format(&Rfc3339);
    zip.set_comment(format!("Postit Canvas {}", saved.unwrap_or_default()))?;
    zip.finish()?.flush()?;
    Ok(missing)
}

/// Reads an exported zip file or a plain notes file. Nothing is written anywhere.
pub fn open(path: &Path, photos: &PhotoStore) -> Import {
    let opened = File::open(path).and_then(|file| Ok((file.metadata()?.modified().ok(), file)));
    let (modified, file) = match opened {
        Ok(opened) => opened,
        Err(error) => return unreadable(error),
    };
    let Source {
        board,
        saved_at,
        mut zip,
    } = match read(BufReader::new(file)) {
        Ok(source) => source,
        Err(import) => return import,
    };
    // Only an export knows by itself when it was saved. An older copy has it in its name.
    let saved_at = saved_at.or_else(|| {
        let name = path.file_name().and_then(|name| name.to_str());
        let modified = modified.map(OffsetDateTime::from);
        name.and_then(copy_time).or(modified).map(unix_millis)
    });
    let mut missing = sorted_names(&board);
    missing.retain(|name| {
        let in_zip = zip
            .as_mut()
            .is_some_and(|zip| zip.by_name(&place_in_zip(name)).is_ok());
        !in_zip && !photos.is_whole(name)
    });
    Import::Ready {
        board,
        saved_at,
        missing: names_of(missing),
    }
}

/// Copies the photos of a file that `open` has read to the others. When that fails there is
/// none more than before. Gives the names of those that are neither in the file nor here.
pub fn bring_photos(path: &Path, photos: &PhotoStore) -> Result<Vec<String>, String> {
    let describe = |error: &dyn std::fmt::Display| format!("{}: {error}", path.display());
    let file = File::open(path).map_err(|error| describe(&error))?;
    let size = file.metadata().map_err(|error| describe(&error))?.len();
    let Ok(Source { board, mut zip, .. }) = read(BufReader::new(file)) else {
        return Err(describe(&"the file has changed"));
    };

    let left = Rc::new(Cell::new(size * MAX_GROWTH + SMALL_FILE));
    let mut missing = Vec::new();
    let mut new = Vec::new();
    let mut bring = |name: &PhotoName| -> Result<bool, String> {
        // A damaged file can have the right size, so only its content tells. With the good
        // picture from the zip file it is repaired.
        if photos.is_whole(name) {
            return Ok(true);
        }
        let is_new = photos.size(name).is_none();
        let entry = match zip.as_mut().map(|zip| zip.by_name(&place_in_zip(name))) {
            Some(Ok(entry)) => entry,
            Some(Err(ZipError::Io(error))) if !picture::is_damage(&error) => {
                return Err(describe(&error));
            }
            _ => return Ok(false),
        };
        let content = Limited {
            inner: entry,
            left: left.clone(),
        };
        let is_good = photos.add_as(name, content)?.is_ok();
        if is_good && is_new {
            new.push(name.clone());
        }
        Ok(is_good)
    };
    let names = sorted_names(&board);
    for name in &names {
        match bring(name) {
            Ok(true) => {}
            Ok(false) => missing.push(name.clone()),
            Err(problem) => {
                photos.forget(&new);
                return Err(problem);
            }
        }
    }
    photos.keep(&names);
    Ok(names_of(missing))
}

/// What is in a file, and the way to its photos.
struct Source<R> {
    board: BoardFile,
    saved_at: Option<i64>,
    zip: Option<ZipArchive<Limited<R>>>,
}

fn unreadable(error: io::Error) -> Import {
    Import::Unreadable {
        message: error.to_string(),
    }
}

fn read<R: Read + Seek>(mut file: R) -> Result<Source<R>, Import> {
    // Every zip file starts with this, whatever its name is.
    file.rewind().map_err(unreadable)?;
    let is_zip = read_some(&mut file, 2).map_err(unreadable)? == b"PK";
    file.rewind().map_err(unreadable)?;
    if !is_zip {
        let text = read_some(&mut file, MAX_BYTES + 1).map_err(unreadable)?;
        let board = read_notes(&text)?;
        return Ok(Source {
            board,
            saved_at: None,
            zip: None,
        });
    }

    let damaged = |error: io::Error| match picture::is_damage(&error) {
        true => Import::Damaged,
        false => unreadable(error),
    };
    let left = Rc::new(Cell::new(MAX_DIRECTORY_BYTES));
    let file = Limited {
        inner: file,
        left: left.clone(),
    };
    let mut zip = match ZipArchive::new(file) {
        Ok(zip) => zip,
        Err(ZipError::Io(error)) => return Err(damaged(error)),
        Err(_) => return Err(Import::Damaged),
    };
    left.set(u64::MAX);
    let saved_at = export_time(zip.comment());
    let board = match zip.by_name(NOTES_FILE) {
        // The size that the zip file gives for the content can be wrong, so it does not count.
        Ok(file) => read_notes(&read_some(file, MAX_BYTES + 1).map_err(damaged)?)?,
        Err(ZipError::FileNotFound) => return Err(Import::Foreign),
        Err(ZipError::Io(error)) => return Err(damaged(error)),
        Err(_) => return Err(Import::Damaged),
    };
    Ok(Source {
        board,
        saved_at,
        zip: Some(zip),
    })
}

fn read_some(file: impl Read, length: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    file.take(length).read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn read_notes(text: &[u8]) -> Result<BoardFile, Import> {
    if text.len() as u64 > MAX_BYTES {
        return Err(Import::TooLarge);
    }
    match board::read(text) {
        Content::Good(board) => Ok(board),
        Content::Newer => Err(Import::Newer),
        Content::Damaged if looks_like_notes(text) => Err(Import::Damaged),
        Content::Damaged => Err(Import::Foreign),
    }
}

/// Gives out only so many bytes, then the content counts as damaged. The number can be
/// changed from outside, also while the reader belongs to something else.
struct Limited<R> {
    inner: R,
    left: Rc<Cell<u64>>,
}

impl<R: Read> Read for Limited<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let length = self.inner.read(buffer)?;
        let left = self.left.get().checked_sub(length as u64);
        self.left.set(left.ok_or(ErrorKind::InvalidData)?);
        Ok(length)
    }
}

impl<R: Seek> Seek for Limited<R> {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.inner.seek(to)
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
    use crate::board::tests::{board, board_with};
    use crate::photos::tests::{add, picture, reopened, store};
    use std::fs;
    use std::io::Cursor;
    use tempfile::TempDir;
    use time::macros::datetime;

    const NOW: OffsetDateTime = datetime!(2026-12-29 01:30:10 +3);

    /// Everything but photos.
    fn sample() -> BoardFile {
        let text = include_str!("../../src/storage/sample-board-v2.json");
        let Content::Good(board) = board::read(text.as_bytes()) else {
            panic!("the sample is not a good board");
        };
        board
    }

    fn export(board: &BoardFile, path: &Path, now: OffsetDateTime) -> Result<(), String> {
        super::export(board, &store().1, path, now).map(|missing| assert!(missing.is_empty()))
    }

    fn open(path: &Path) -> Import {
        super::open(path, &store().1)
    }

    fn read(bytes: &[u8]) -> Import {
        match super::read(Cursor::new(bytes)) {
            Ok(Source {
                board, saved_at, ..
            }) => ready(board, saved_at),
            Err(import) => import,
        }
    }

    fn ready(board: BoardFile, saved_at: Option<i64>) -> Import {
        let missing = vec![];
        Import::Ready {
            board,
            saved_at,
            missing,
        }
    }

    fn exported() -> Vec<u8> {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("notes.zip");
        export(&sample(), &path, NOW).unwrap();
        fs::read(path).unwrap()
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
        assert_eq!(open(&path), ready(sample(), Some(unix_millis(NOW))));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn plain_files_and_older_copies_of_all_versions_can_be_imported() {
        let dir = TempDir::new().unwrap();
        let v1 = include_bytes!("../../src/storage/sample-board-v1.json");
        let v2 = include_bytes!("../../src/storage/sample-board-v2.json");
        let v3 = include_bytes!("../../src/storage/sample-board.json");
        let copy_time = unix_millis(datetime!(2026-12-01 08:15:30.250 UTC));
        let modified = datetime!(2026-11-11 11:11 UTC);
        let right = Some(board::Side::Right);
        for (content, arrows) in [(&v1[..], None), (&v2[..], right), (&v3[..], right)] {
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
                let Import::Ready {
                    board,
                    saved_at,
                    missing,
                } = open(&path)
                else {
                    panic!("{name} cannot be imported");
                };
                assert_eq!(saved_at, Some(time));
                assert_eq!(board.version, 3);
                assert_eq!(missing.len(), board.photo_names().len());
                assert_eq!(board.notes.len(), 2);
                assert_eq!(board.arrows[0].from_side, arrows);
            }
        }
        // Packed by the user, without the time of an export.
        let Import::Ready {
            board, saved_at, ..
        } = read(&zip_with("board.json", v1))
        else {
            panic!("the zip file cannot be imported");
        };
        assert_eq!((board.notes.len(), saved_at), (2, None));
    }

    #[test]
    fn a_damaged_file_is_told_from_one_of_another_program() {
        let notes = serde_json::to_vec(&sample()).unwrap();
        let export = exported();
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
        let newer = br#"{"version":4,"cards":[]}"#;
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
    fn a_list_of_very_many_files_is_not_read_to_its_end() {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        for index in 0..600 {
            let name = format!("{index}{}", "x".repeat(60_000));
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
        }
        let packed = zip.finish().unwrap().into_inner();
        assert_eq!(read(&packed), Import::Damaged);
    }

    /// Two photos on the canvas, one of them twice, and one in "Recently deleted".
    fn with_photos(photos: &PhotoStore) -> BoardFile {
        let names = [1, 2, 3].map(|number| add(photos, &picture(number)));
        let [a, b, c] = names.each_ref().map(PhotoName::as_str);
        board_with(&[a, b, a], &[c])
    }

    #[test]
    fn an_export_holds_every_photo_once_as_it_is() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let path = dir.path().join("notes.zip");
        assert_eq!(super::export(&board, &photos, &path, NOW), Ok(vec![]));

        let mut zip = ZipArchive::new(File::open(&path).unwrap()).unwrap();
        assert_eq!(zip.len(), 4);
        for name in board.photo_names() {
            let mut file = zip.by_name(&format!("photos/{}", name.as_str())).unwrap();
            assert_eq!(file.compression(), CompressionMethod::Stored);
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes).unwrap();
            assert_eq!(bytes, photos.read(&name).unwrap());
        }
        drop(zip);

        // On another computer.
        let (_dir, others) = store();
        assert_eq!(
            super::open(&path, &others),
            ready(board.clone(), Some(unix_millis(NOW)))
        );
        assert_eq!(
            others.size(&sorted_names(&board)[0]),
            None,
            "looking changes nothing"
        );
        for _ in 0..2 {
            assert_eq!(bring_photos(&path, &others), Ok(vec![]));
            for name in board.photo_names() {
                assert_eq!(others.read(&name), photos.read(&name));
            }
        }
        others.remove_unused(&Default::default());
        assert!(
            others.size(&sorted_names(&board)[0]).is_some(),
            "they are in use"
        );
    }

    #[test]
    fn missing_and_damaged_photos_do_not_stop_an_export() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let [first, second, third] = &sorted_names(&board)[..] else {
            panic!("there are three photos");
        };
        let file = |name: &PhotoName| dir.path().join("photos").join(name.as_str());
        fs::remove_file(file(first)).unwrap();
        fs::write(file(third), vec![7; 500_000]).unwrap();
        let path = dir.path().join("notes.zip");
        let lost = [first, third].map(|name| name.as_str().to_string());
        assert_eq!(
            super::export(&board, &photos, &path, NOW),
            Ok(lost.to_vec())
        );

        let (_dir, others) = store();
        assert_eq!(bring_photos(&path, &others), Ok(lost.to_vec()));
        assert_eq!(others.read(second), photos.read(second));
        assert_eq!([first, third].map(|name| others.size(name)), [None, None]);
    }

    #[test]
    fn a_notes_file_without_its_photos_shows_those_that_are_here() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let names = sorted_names(&board);
        fs::remove_file(dir.path().join("photos").join(names[1].as_str())).unwrap();
        let path = dir.path().join("board.json");
        fs::write(&path, serde_json::to_vec(&board).unwrap()).unwrap();
        let lost = vec![names[1].as_str().to_string()];
        assert!(
            matches!(super::open(&path, &photos), Import::Ready { missing, .. } if missing == lost)
        );
        let photos = reopened(&photos);
        assert_eq!(bring_photos(&path, &photos), Ok(lost));
        photos.remove_unused(&Default::default());
        assert!(photos.size(&names[0]).is_some());
    }

    /// Changes a file but not its length, like a bad place on the disk.
    fn spoil(dir: &TempDir, name: &PhotoName) -> Vec<u8> {
        let path = dir.path().join("photos").join(name.as_str());
        let mut bytes = fs::read(&path).unwrap();
        let middle = bytes.len() / 2;
        bytes[middle] ^= 1;
        fs::write(&path, &bytes).unwrap();
        bytes
    }

    #[test]
    fn an_import_repairs_a_damaged_photo_of_the_same_length() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let path = dir.path().join("notes.zip");
        super::export(&board, &photos, &path, NOW).unwrap();
        let name = &sorted_names(&board)[1];
        let good = photos.read(name);
        spoil(&dir, name);
        assert_eq!(photos.read(name), None);

        let photos = reopened(&photos);
        assert!(
            matches!(super::open(&path, &photos), Import::Ready { missing, .. } if missing.is_empty())
        );
        assert_eq!(bring_photos(&path, &photos), Ok(vec![]));
        assert_eq!(photos.read(name), good);
        let files = fs::read_dir(dir.path().join("photos")).unwrap().count();
        assert_eq!(files, 3, "nothing unfinished stays");
    }

    #[test]
    fn a_damaged_photo_in_a_zip_file_changes_nothing_here() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let names = sorted_names(&board);
        let text = serde_json::to_vec(&board).unwrap();
        let good = photos.read(&names[0]);
        let mut damaged = photos.read(&names[1]).unwrap();
        damaged[40] ^= 1;
        let packed = zip_of(&[
            ("board.json", &text),
            (&place_in_zip(&names[0]), &damaged),
            (&place_in_zip(&names[1]), &damaged),
        ]);
        let path = dir.path().join("damaged.zip");
        fs::write(&path, packed).unwrap();
        let here = spoil(&dir, &names[1]);

        let lost = vec![names[1].as_str().to_string()];
        assert_eq!(bring_photos(&path, &photos), Ok(lost));
        assert_eq!(photos.read(&names[0]), good);
        let file = dir.path().join("photos").join(names[1].as_str());
        assert_eq!(fs::read(file).unwrap(), here);
    }

    #[test]
    fn a_notes_file_counts_a_damaged_photo_that_is_here_as_missing() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let path = dir.path().join("board.json");
        fs::write(&path, serde_json::to_vec(&board).unwrap()).unwrap();
        let name = &sorted_names(&board)[1];
        spoil(&dir, name);
        let lost = vec![name.as_str().to_string()];
        assert!(
            matches!(super::open(&path, &photos), Import::Ready { missing, .. } if missing == lost)
        );
        assert_eq!(bring_photos(&path, &photos), Ok(lost));
    }

    fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, content) in files {
            zip.start_file(*name, options).unwrap();
            zip.write_all(content).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn a_photo_that_is_not_what_its_name_says_does_not_come_in() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let names = sorted_names(&board);
        let place = |index: usize| place_in_zip(&names[index]);
        let text = serde_json::to_vec(&board).unwrap();
        let path = dir.path().join("made by hand.zip");
        let good = photos.read(&names[1]).unwrap();
        let packed = zip_of(&[
            ("board.json", &text),
            (&place(0), b"MZ, not a picture at all"),
            (&place(1), &good),
            (&place(2), &good),
            ("photos/../../evil.png", &good),
            ("photos/holiday.png", &good),
        ]);
        fs::write(&path, packed).unwrap();
        let (other_dir, others) = store();
        let lost = [&names[0], &names[2]].map(|name| name.as_str().to_string());
        assert_eq!(bring_photos(&path, &others), Ok(lost.to_vec()));
        let files = |folder: &Path| fs::read_dir(folder).unwrap().count();
        assert_eq!(
            (
                files(other_dir.path()),
                files(&other_dir.path().join("photos"))
            ),
            (1, 1)
        );
        assert_eq!(others.read(&names[1]), Some(good));
    }

    #[test]
    fn a_small_zip_file_cannot_fill_the_disk() {
        let (dir, photos) = store();
        // Each is a good picture with many zeros behind it.
        let bombs: Vec<_> = (0..4)
            .map(|number| [picture(number), vec![0; 30_000_000]].concat())
            .collect();
        let names: Vec<_> = bombs.iter().map(|bytes| add(&photos, bytes)).collect();
        let files: Vec<_> = names.iter().map(PhotoName::as_str).collect();
        let text = serde_json::to_vec(&board_with(&files, &[])).unwrap();
        let places: Vec<_> = names.iter().map(place_in_zip).collect();
        let mut content = vec![("board.json", &text[..])];
        content.extend(
            places
                .iter()
                .zip(&bombs)
                .map(|(name, bytes)| (&name[..], &bytes[..])),
        );
        let path = dir.path().join("bomb.zip");
        fs::write(&path, zip_of(&content)).unwrap();
        assert!(fs::metadata(&path).unwrap().len() < 1_000_000);

        let (_dir, others) = store();
        assert_eq!(bring_photos(&path, &others).unwrap().len(), 2);
        let kept: u64 = names.iter().filter_map(|name| others.size(name)).sum();
        assert!(kept < SMALL_FILE, "{kept}");
    }

    #[test]
    fn when_the_photos_cannot_be_kept_none_of_them_stays() {
        let (dir, photos) = store();
        let board = with_photos(&photos);
        let path = dir.path().join("notes.zip");
        super::export(&board, &photos, &path, NOW).unwrap();
        let (other_dir, others) = store();
        // A folder in the place of the second one: it cannot take its place.
        let names = sorted_names(&board);
        let blocked = other_dir.path().join("photos").join(names[1].as_str());
        fs::create_dir_all(blocked.join("inside")).unwrap();
        assert!(bring_photos(&path, &others).is_err());
        assert_eq!(others.size(&names[0]), None);
        assert!(bring_photos(&dir.path().join("gone.zip"), &others).is_err());
    }

    #[test]
    fn a_file_that_cannot_be_read_gives_the_reason() {
        let dir = TempDir::new().unwrap();
        for path in [dir.path().join("gone.zip"), dir.path().to_path_buf()] {
            assert!(matches!(open(&path), Import::Unreadable { message } if !message.is_empty()));
        }
    }
}
