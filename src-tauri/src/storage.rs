//! Keeps the board in one file, with older copies next to it.
//!
//! `board.json` is only ever replaced as a whole: the new content goes to a
//! temporary file first, and that file takes the place of the old one in a
//! single step. Whatever interrupts a save, one complete file is there.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use time::{OffsetDateTime, PrimitiveDateTime, macros::format_description};

use crate::board::{self, BoardFile, Content, FORMAT_VERSION};
use crate::photos::PhotoName;

const NEWER_FILE: &str = "the notes file was written by a newer version of the app";

/// How the names of the ordinary copies start. App 0.2.0 takes every file with such a
/// name for one of them, so the copies from before an import have another name.
const ORDINARY: &str = "board-";
const BEFORE_IMPORT: &str = "before-import-";
const KEEP_BEFORE_IMPORT: time::Duration = time::Duration::days(30);

/// How the names of damaged files start that were put aside.
const DAMAGED: &str = "board-damaged-";

/// The end of the name of a file that is still being written.
pub const UNFINISHED: &str = ".unfinished";

const BACKUP_EVERY: time::Duration = time::Duration::minutes(2);

pub struct Storage {
    dir: PathBuf,
    /// Saving is allowed only after a load that found nothing that a save could destroy.
    may_save: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Loaded {
    /// `board` is empty at the very first start.
    Ready {
        board: Option<BoardFile>,
        notice: Option<Notice>,
    },
    /// The file comes from a newer version of the app and stays as it is.
    Newer { path: PathBuf },
    /// The file is there but could not be read or set aside. It stays as it is.
    Unreadable { path: PathBuf, message: String },
}

/// What the user has to know about a load that did not go as usual.
#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Notice {
    /// The notes come from an older copy.
    Restored {
        /// When the copy was made, in milliseconds since 1970.
        copy_from: i64,
        damaged_file: Option<PathBuf>,
    },
    /// Nothing readable was left.
    StartedEmpty { damaged_file: PathBuf },
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// The board is saved, but the older copy could not be made.
    pub backup_problem: Option<String>,
}

impl Storage {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            may_save: false,
        }
    }

    fn main_file(&self) -> PathBuf {
        self.dir.join("board.json")
    }

    fn backup_dir(&self) -> PathBuf {
        self.dir.join("backups")
    }

    /// The folder with the older copies, when there are any.
    pub fn copies(&self) -> Result<PathBuf, String> {
        let dir = self.backup_dir();
        match self.backups() {
            Ok(backups) if backups.is_empty() => Err("There is no older copy yet.".into()),
            Ok(_) => std::path::absolute(&dir).map_err(describe(&dir)),
            Err(error) => Err(describe(&dir)(error)),
        }
    }

    pub fn load(&mut self) -> Loaded {
        self.load_at(OffsetDateTime::now_utc())
    }

    pub fn save(&mut self, board: &BoardFile) -> Result<Saved, String> {
        self.save_at(board, OffsetDateTime::now_utc())
    }

    /// Keeps a copy of the board from before an import, whatever the age of the newest one is.
    /// It stays for a month and does not count among the ordinary ones. The board itself is
    /// not saved. Without the right to save it there is no copy either, so whoever needs one
    /// before a change knows that the change must not happen.
    pub fn keep_copy(&self, board: &BoardFile) -> Result<(), String> {
        self.keep_copy_at(board, OffsetDateTime::now_utc())
    }

    fn keep_copy_at(&self, board: &BoardFile, now: OffsetDateTime) -> Result<(), String> {
        let bytes = self.checked(board)?;
        let path = self.main_file();
        if let Some(old) = read_file(&path).map_err(describe(&path))?
            && board::read(&old) == Content::Newer
        {
            return Err(NEWER_FILE.into());
        }
        self.write_copy(BEFORE_IMPORT, &bytes, now)
            .map_err(describe(&self.backup_dir()))?;
        // The copy is there. That an old one could not be removed is no problem now.
        let _ = self.remove_old_import_copies(now);
        Ok(())
    }

    fn load_at(&mut self, now: OffsetDateTime) -> Loaded {
        let loaded = self.find_board(now);
        self.may_save = matches!(loaded, Loaded::Ready { .. });
        loaded
    }

    fn find_board(&self, now: OffsetDateTime) -> Loaded {
        let path = self.main_file();
        let is_damaged = match read_file(&path) {
            Ok(Some(bytes)) => match board::read(&bytes) {
                Content::Good(board) => {
                    return Loaded::Ready {
                        board: Some(board),
                        notice: None,
                    };
                }
                Content::Newer => return Loaded::Newer { path },
                Content::Damaged => true,
            },
            Ok(None) => false,
            // Not proof of damage: the disk or another program may be in the way.
            Err(error) => return unreadable(path, error),
        };

        let backups = match self.backups() {
            Ok(backups) => backups,
            Err(error) => return unreadable(self.backup_dir(), error),
        };
        let mut good_copy = None;
        let mut damaged_copy = None;
        for (made, path) in backups.into_iter().rev() {
            match read_file(&path).map(|bytes| bytes.as_deref().map(board::read)) {
                Ok(Some(Content::Good(board))) => {
                    good_copy = Some((made, board));
                    break;
                }
                Ok(Some(Content::Newer)) => return Loaded::Newer { path },
                Ok(Some(Content::Damaged)) => damaged_copy = Some(path),
                Ok(None) => {}
                Err(error) => return unreadable(path, error),
            }
        }

        let damaged_file = if is_damaged {
            match self.set_aside(now) {
                Ok(path) => Some(path),
                Err(error) => return unreadable(path, error),
            }
        } else {
            None
        };

        match (good_copy, damaged_file.or(damaged_copy)) {
            (Some((made, board)), damaged_file) => Loaded::Ready {
                board: Some(board),
                notice: Some(Notice::Restored {
                    copy_from: unix_millis(made),
                    damaged_file,
                }),
            },
            (None, Some(damaged_file)) => Loaded::Ready {
                board: None,
                notice: Some(Notice::StartedEmpty { damaged_file }),
            },
            (None, None) => Loaded::Ready {
                board: None,
                notice: None,
            },
        }
    }

    /// The content for a file, if it is allowed to be written.
    fn checked(&self, board: &BoardFile) -> Result<Vec<u8>, String> {
        if !self.may_save {
            return Err("the notes file was not opened, so it is not overwritten".into());
        }
        if board.version != FORMAT_VERSION {
            return Err(format!("unknown format version {}", board.version));
        }
        let bytes = serde_json::to_vec(board).map_err(|error| error.to_string())?;
        // Never write what the next start would call damaged.
        if !matches!(board::read(&bytes), Content::Good(_)) {
            return Err("the board has two items with the same id".into());
        }
        Ok(bytes)
    }

    fn save_at(&mut self, board: &BoardFile, now: OffsetDateTime) -> Result<Saved, String> {
        let bytes = self.checked(board)?;
        let path = self.main_file();
        fs::create_dir_all(&self.dir).map_err(describe(&self.dir))?;
        // The file can have changed since the last save, for example because a
        // newer version of the app was used in between.
        let mut backup_problem = None;
        if let Some(old) = read_file(&path).map_err(describe(&path))? {
            match board::read(&old) {
                Content::Good(_) => {
                    // An older app can go on only from a copy in its own format.
                    let result = if board::is_older(&old) {
                        self.write_copy(ORDINARY, &old, now)
                    } else {
                        self.back_up(&old, now)
                    };
                    if let Err(error) = result {
                        backup_problem = Some(describe(&self.backup_dir())(error));
                    }
                }
                Content::Newer => {
                    return Err(NEWER_FILE.into());
                }
                Content::Damaged => {
                    self.set_aside(now).map_err(describe(&path))?;
                }
            }
        }

        write_whole(&path, &bytes).map_err(describe(&path))?;
        Ok(Saved { backup_problem })
    }

    /// Moves the damaged file out of the way under a name of its own.
    fn set_aside(&self, now: OffsetDateTime) -> io::Result<PathBuf> {
        let stamp = file_stamp(now);
        let free_name = (0..)
            .map(|count| match count {
                0 => self.dir.join(format!("{DAMAGED}{stamp}.json")),
                _ => self.dir.join(format!("{DAMAGED}{stamp}-{count}.json")),
            })
            .find(|path| !path.exists())
            .expect("there is always a next number");
        replace(&self.main_file(), &free_name)?;
        Ok(free_name)
    }

    /// The photos that the notes file or any older copy needs. Nothing when that is not
    /// certain, for example because a copy cannot be read. Then no photo may be removed.
    pub fn used_photos(&self) -> Option<HashSet<PhotoName>> {
        self.used_photos_at(OffsetDateTime::now_utc())
    }

    fn used_photos_at(&self, now: OffsetDateTime) -> Option<HashSet<PhotoName>> {
        let mut used = HashSet::new();
        let copies = self.backups().ok()?.into_iter().map(|(_, path)| path);
        for path in copies.chain([self.main_file()]) {
            match board::read(&read_file(&path).ok()??) {
                Content::Good(board) => used.extend(board.photo_names()),
                Content::Newer | Content::Damaged => return None,
            }
        }
        for entry in fs::read_dir(&self.dir).ok()? {
            let entry = entry.ok()?;
            let name = entry.file_name();
            let Some(stamp) = name.to_str().and_then(|name| name.strip_prefix(DAMAGED)) else {
                continue;
            };
            // Somebody may still want to save something from a damaged file. What it says is
            // not everything that was in it, so for a while all photos stay.
            let made = stamp.get(..STAMP_LENGTH).and_then(time_of)?;
            if now - made <= KEEP_BEFORE_IMPORT {
                return None;
            }
            let bytes = read_file(&entry.path()).ok()??;
            let words = bytes.split(|byte| *byte == b'"');
            used.extend(words.filter_map(|word| PhotoName::parse(str::from_utf8(word).ok()?)));
        }
        Some(used)
    }

    /// The older copies of both kinds with the time they were made, oldest first.
    fn backups(&self) -> io::Result<Vec<(OffsetDateTime, PathBuf)>> {
        let mut backups = self.copies_named(ORDINARY)?;
        backups.append(&mut self.copies_named(BEFORE_IMPORT)?);
        backups.sort();
        Ok(backups)
    }

    fn copies_named(&self, start: &str) -> io::Result<Vec<(OffsetDateTime, PathBuf)>> {
        let entries = match fs::read_dir(self.backup_dir()) {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error),
        };
        let mut backups = Vec::new();
        for entry in entries {
            let path = entry?.path();
            if let Some(made) = path
                .file_name()
                .and_then(|name| time_in_name(name.to_str()?, start))
            {
                backups.push((made, path));
            }
        }
        backups.sort();
        Ok(backups)
    }

    /// Keeps `old` as a copy, unless there is a very recent one already.
    fn back_up(&self, old: &[u8], now: OffsetDateTime) -> io::Result<()> {
        let backups = self.copies_named(ORDINARY)?;
        if let Some((newest, _)) = backups.last()
            && *newest <= now
            && now - *newest < BACKUP_EVERY
        {
            return Ok(());
        }
        self.write_copy(ORDINARY, old, now)?;
        self.remove_old_copies(now)?;
        self.remove_old_import_copies(now)
    }

    fn write_copy(&self, start: &str, bytes: &[u8], now: OffsetDateTime) -> io::Result<()> {
        let dir = self.backup_dir();
        fs::create_dir_all(&dir)?;
        write_whole(&dir.join(format!("{start}{}.json", file_stamp(now))), bytes)
    }

    fn remove_old_copies(&self, now: OffsetDateTime) -> io::Result<()> {
        let times: Vec<_> = self.copies_named(ORDINARY)?;
        for (made, path) in &times {
            if !is_worth_keeping(*made, times.iter().map(|(time, _)| *time), now) {
                fs::remove_file(path)?;
            }
        }
        Ok(())
    }

    fn remove_old_import_copies(&self, now: OffsetDateTime) -> io::Result<()> {
        for (made, path) in self.copies_named(BEFORE_IMPORT)? {
            if now - made > KEEP_BEFORE_IMPORT {
                fs::remove_file(path)?;
            }
        }
        Ok(())
    }
}

/// The ten newest copies stay, then the last one of every hour for a day and
/// the last one of every day for a month.
fn is_worth_keeping(
    made: OffsetDateTime,
    all: impl Iterator<Item = OffsetDateTime>,
    now: OffsetDateTime,
) -> bool {
    let newer: Vec<_> = all.filter(|other| *other > made).collect();
    let hour = |time: OffsetDateTime| time.unix_timestamp().div_euclid(3600);
    let last_of_hour = newer.iter().all(|other| hour(*other) != hour(made));
    let last_of_day = newer.iter().all(|other| other.date() != made.date());
    newer.len() < 10
        || (last_of_hour && now - made < time::Duration::days(1))
        || (last_of_day && now - made < time::Duration::days(30))
}

pub fn read_file(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match with_patience(|| fs::read(path)) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// Writes a file so that it is either complete or not there at all.
pub fn write_whole(path: &Path, bytes: &[u8]) -> io::Result<()> {
    write_whole_with(path, |file| file.write_all(bytes))
}

/// The same for content that is too large for the memory. Without success there is no new file.
pub fn write_whole_with<T>(
    path: &Path,
    write: impl FnOnce(&mut File) -> io::Result<T>,
) -> io::Result<T> {
    let mut unfinished = path.as_os_str().to_owned();
    unfinished.push(UNFINISHED);
    let unfinished = PathBuf::from(unfinished);
    let result = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(true)
        .open(&unfinished)
        .and_then(|mut file| {
            let result = write(&mut file)?;
            // Without this a power cut could leave the new name with no content.
            file.sync_all()?;
            Ok(result)
        })
        .and_then(|result| replace(&unfinished, path).map(|()| result));
    if result.is_err() {
        let _ = fs::remove_file(&unfinished);
    }
    result
}

pub fn replace(from: &Path, to: &Path) -> io::Result<()> {
    with_patience(|| fs::rename(from, to))?;
    #[cfg(unix)]
    if let Some(dir) = to.parent() {
        File::open(dir)?.sync_all()?;
    }
    Ok(())
}

/// Virus scanners and search indexers hold a fresh file for a moment.
pub fn with_patience<T>(action: impl Fn() -> io::Result<T>) -> io::Result<T> {
    for wait in [20, 80, 200] {
        match action() {
            Err(error)
                if matches!(
                    error.kind(),
                    ErrorKind::PermissionDenied | ErrorKind::ResourceBusy
                ) || error.raw_os_error() == Some(SHARING_VIOLATION) =>
            {
                thread::sleep(Duration::from_millis(wait));
            }
            result => return result,
        }
    }
    action()
}

/// The Windows error for a file that another program has open.
const SHARING_VIOLATION: i32 = if cfg!(windows) { 32 } else { i32::MIN };

fn unreadable(path: PathBuf, error: io::Error) -> Loaded {
    Loaded::Unreadable {
        path,
        message: error.to_string(),
    }
}

fn describe(path: &Path) -> impl Fn(io::Error) -> String {
    move |error| format!("{}: {error}", path.display())
}

const STAMP_LENGTH: usize = "2026-12-29T12-00-00-000Z".len();

/// UTC, so that the order of the names is the order in time.
fn file_stamp(time: OffsetDateTime) -> String {
    time.format(format_description!(
        "[year]-[month]-[day]T[hour]-[minute]-[second]-[subsecond digits:3]Z"
    ))
    .expect("every part of the format exists in a full date and time")
}

/// When a copy was made, from the name of its file.
pub fn copy_time(file_name: &str) -> Option<OffsetDateTime> {
    time_in_name(file_name, ORDINARY).or_else(|| time_in_name(file_name, BEFORE_IMPORT))
}

fn time_in_name(file_name: &str, start: &str) -> Option<OffsetDateTime> {
    time_of(file_name.strip_prefix(start)?.strip_suffix(".json")?)
}

/// The other way round than `file_stamp`.
fn time_of(stamp: &str) -> Option<OffsetDateTime> {
    let format =
        format_description!("[year]-[month]-[day]T[hour]-[minute]-[second]-[subsecond digits:3]Z");
    PrimitiveDateTime::parse(stamp, format)
        .ok()
        .map(PrimitiveDateTime::assume_utc)
}

pub fn unix_millis(time: OffsetDateTime) -> i64 {
    (time.unix_timestamp_nanos() / 1_000_000) as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::tests::{board, board_with};
    use tempfile::TempDir;
    use time::macros::datetime;

    const START: OffsetDateTime = datetime!(2026-12-29 12:00 UTC);

    fn minutes(count: i64) -> OffsetDateTime {
        START + time::Duration::minutes(count)
    }

    /// A folder in which the boards "0", "1", ... were saved ten minutes apart.
    fn folder_with(saves: i64) -> (TempDir, Storage) {
        let dir = TempDir::new().unwrap();
        let mut storage = Storage::new(dir.path().join("data"));
        storage.load_at(START);
        for count in 0..saves {
            storage
                .save_at(&board(&[&count.to_string()]), minutes(count * 10))
                .unwrap();
        }
        (dir, storage)
    }

    fn reopened(storage: &Storage) -> Storage {
        Storage::new(storage.dir.clone())
    }

    fn files(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn the_first_start_is_empty_and_leaves_nothing_behind() {
        let (_dir, storage) = folder_with(0);
        assert_eq!(
            reopened(&storage).load_at(START),
            Loaded::Ready {
                board: None,
                notice: None
            }
        );
        assert!(!storage.dir.exists());
    }

    #[test]
    fn a_saved_board_is_there_after_a_restart() {
        let (_dir, storage) = folder_with(3);
        assert_eq!(
            reopened(&storage).load_at(minutes(60)),
            Loaded::Ready {
                board: Some(board(&["2"])),
                notice: None
            }
        );
        assert_eq!(files(&storage.dir), ["backups", "board.json"]);
    }

    #[test]
    fn a_save_that_broke_off_leaves_the_last_board() {
        let (_dir, storage) = folder_with(2);
        let unfinished = storage.dir.join("board.json.unfinished");
        fs::write(&unfinished, br#"{"version":1,"no"#).unwrap();

        let mut storage = reopened(&storage);
        let Loaded::Ready {
            board: found,
            notice: None,
        } = storage.load_at(minutes(60))
        else {
            panic!("not loaded");
        };
        assert_eq!(found, Some(board(&["1"])));
        storage.save_at(&board(&["next"]), minutes(61)).unwrap();
        assert!(!unfinished.exists());
    }

    #[test]
    fn a_save_that_fails_says_so_and_leaves_the_last_board() {
        let (_dir, mut storage) = folder_with(2);
        // A folder in the place of the temporary file: writing is not possible.
        fs::create_dir(storage.dir.join("board.json.unfinished")).unwrap();
        let problem = storage.save_at(&board(&["lost"]), minutes(60)).unwrap_err();
        assert!(problem.contains("board.json"), "{problem}");
        assert_eq!(
            reopened(&storage).load_at(minutes(61)),
            Loaded::Ready {
                board: Some(board(&["1"])),
                notice: None
            }
        );
    }

    #[test]
    fn a_damaged_file_is_kept_and_the_newest_good_copy_opens() {
        let (_dir, storage) = folder_with(4);
        fs::write(storage.main_file(), b"\0\0\0\0").unwrap();
        // The newest copy (board "2") is broken as well.
        let (_, newest) = storage.backups().unwrap().pop().unwrap();
        fs::write(newest, b"{").unwrap();

        let mut storage = reopened(&storage);
        let Loaded::Ready {
            board: found,
            notice:
                Some(Notice::Restored {
                    copy_from,
                    damaged_file: Some(damaged),
                }),
        } = storage.load_at(minutes(60))
        else {
            panic!("not restored");
        };
        assert_eq!(found, Some(board(&["1"])));
        assert_eq!(copy_from, unix_millis(minutes(20)));
        assert_eq!(fs::read(&damaged).unwrap(), b"\0\0\0\0");

        storage.save_at(&board(&["go on"]), minutes(61)).unwrap();
        assert_eq!(fs::read(&damaged).unwrap(), b"\0\0\0\0");
    }

    #[test]
    fn a_damaged_file_without_copies_is_kept_too() {
        let (_dir, storage) = folder_with(1);
        fs::write(storage.main_file(), b"oops").unwrap();
        let mut storage = reopened(&storage);
        let Loaded::Ready {
            board: None,
            notice: Some(Notice::StartedEmpty { damaged_file }),
        } = storage.load_at(minutes(60))
        else {
            panic!("not started empty");
        };
        storage.save_at(&board(&["new"]), minutes(60)).unwrap();
        assert_eq!(fs::read(damaged_file).unwrap(), b"oops");
    }

    #[test]
    fn a_file_that_got_damaged_while_the_app_runs_is_not_overwritten() {
        let (_dir, mut storage) = folder_with(1);
        for content in ["first", "second"] {
            fs::write(storage.main_file(), content).unwrap();
            storage.save_at(&board(&["new"]), minutes(60)).unwrap();
        }
        let kept: Vec<_> = files(&storage.dir)
            .into_iter()
            .filter(|name| name.starts_with("board-damaged"))
            .collect();
        assert_eq!(kept.len(), 2);
    }

    #[test]
    fn a_missing_file_is_replaced_by_the_newest_copy() {
        let (_dir, storage) = folder_with(3);
        fs::remove_file(storage.main_file()).unwrap();
        assert_eq!(
            reopened(&storage).load_at(minutes(60)),
            Loaded::Ready {
                board: Some(board(&["1"])),
                notice: Some(Notice::Restored {
                    copy_from: unix_millis(minutes(20)),
                    damaged_file: None
                })
            }
        );
    }

    #[test]
    fn a_file_of_version_1_is_opened_and_kept_as_a_copy() {
        let old = include_bytes!("../../src/storage/sample-board-v1.json");
        let (_dir, storage) = folder_with(0);
        fs::create_dir_all(&storage.dir).unwrap();
        fs::write(storage.main_file(), old).unwrap();

        let mut storage = reopened(&storage);
        let Loaded::Ready {
            board: Some(found),
            notice: None,
        } = storage.load_at(START)
        else {
            panic!("not loaded");
        };
        assert_eq!(fs::read(storage.main_file()).unwrap(), old);
        storage.save_at(&found, minutes(1)).unwrap();
        let (_, copy) = storage.backups().unwrap().pop().unwrap();
        assert_eq!(fs::read(copy).unwrap(), old);

        // The copy is still of use when the new file is lost.
        fs::write(storage.main_file(), b"{").unwrap();
        let Loaded::Ready {
            board: restored, ..
        } = reopened(&storage).load_at(minutes(2))
        else {
            panic!("not restored");
        };
        assert_eq!(restored, Some(found));
    }

    #[test]
    fn the_last_file_of_an_older_version_is_kept_even_right_after_another_copy() {
        let old = include_bytes!("../../src/storage/sample-board-v2.json");
        let (_dir, storage) = folder_with(2);
        fs::write(storage.main_file(), old).unwrap();
        let mut storage = reopened(&storage);
        storage.load_at(minutes(10));
        let now = minutes(10) + time::Duration::seconds(5);
        storage.save_at(&board(&["new"]), now).unwrap();
        let (made, copy) = storage.backups().unwrap().pop().unwrap();
        assert_eq!(made, now);
        assert_eq!(fs::read(copy).unwrap(), old);

        // From then on the copies are as far apart as always.
        storage
            .save_at(&board(&["newer"]), now + time::Duration::seconds(5))
            .unwrap();
        assert_eq!(storage.backups().unwrap().len(), 2);
    }

    /// The names of picture files and what the app says is in use.
    fn names(digits: &str) -> Vec<String> {
        digits
            .chars()
            .map(|digit| format!("{}.jpg", digit.to_string().repeat(64)))
            .collect()
    }

    fn used(storage: &Storage, now: OffsetDateTime) -> Option<Vec<String>> {
        let used = storage.used_photos_at(now)?;
        let mut used: Vec<_> = used.iter().map(|name| name.as_str().to_string()).collect();
        used.sort();
        Some(used)
    }

    /// The photo 1 is in the notes file, 2 is deleted there, 3 and 4 are only in copies.
    fn folder_with_photos() -> (TempDir, Storage) {
        let (dir, mut storage) = folder_with(0);
        let files = names("1234");
        storage
            .save_at(&board_with(&[&files[2]], &[]), minutes(0))
            .unwrap();
        storage
            .save_at(&board_with(&[&files[0]], &[&files[1]]), minutes(10))
            .unwrap();
        storage
            .keep_copy_at(&board_with(&[], &[&files[3]]), minutes(11))
            .unwrap();
        (dir, storage)
    }

    #[test]
    fn photos_in_the_notes_file_and_in_every_copy_are_in_use() {
        let (_dir, storage) = folder_with_photos();
        assert_eq!(used(&storage, minutes(12)), Some(names("1234")));
        for (_, copy) in storage.backups().unwrap() {
            fs::remove_file(copy).unwrap();
        }
        assert_eq!(used(&storage, minutes(12)), Some(names("12")));
    }

    #[test]
    fn as_long_as_something_cannot_be_read_all_photos_are_in_use() {
        let newer = br#"{"version":99}"#;
        for content in [&b"{ damaged"[..], newer] {
            let (_dir, storage) = folder_with_photos();
            fs::write(storage.main_file(), content).unwrap();
            assert_eq!(used(&storage, minutes(12)), None);
            let (_dir, storage) = folder_with_photos();
            let (_, copy) = storage.backups().unwrap().pop().unwrap();
            fs::write(copy, content).unwrap();
            assert_eq!(used(&storage, minutes(12)), None);
        }
        let (_dir, storage) = folder_with_photos();
        fs::remove_file(storage.main_file()).unwrap();
        assert_eq!(used(&storage, minutes(12)), None, "no notes file");
        let (_dir, storage) = folder_with_photos();
        fs::create_dir(
            storage
                .backup_dir()
                .join("board-2026-12-29T12-00-00-000Z.json"),
        )
        .ok();
        fs::remove_dir_all(storage.backup_dir()).unwrap();
        fs::write(storage.backup_dir(), "no folder").unwrap();
        assert_eq!(used(&storage, minutes(12)), None, "no list of the copies");
    }

    #[test]
    fn a_damaged_file_that_was_put_aside_keeps_all_photos_for_a_month_and_its_own_ones_always() {
        let (_dir, mut storage) = folder_with_photos();
        let file = &names("5")[0];
        fs::write(
            storage.main_file(),
            format!(r#"{{"version":3,"file":"{file}","#),
        )
        .unwrap();
        storage.save_at(&board(&["new"]), minutes(20)).unwrap();
        assert_eq!(used(&storage, minutes(21)), None);
        let later = minutes(20) + time::Duration::days(31);
        assert!(used(&storage, later).unwrap().contains(file));
    }

    #[test]
    fn a_file_from_a_newer_version_is_never_changed() {
        let newer = br#"{"version":99,"somethingNew":true}"#;
        let (_dir, mut storage) = folder_with(1);
        fs::write(storage.main_file(), newer).unwrap();

        // While the app is running ...
        assert!(storage.save_at(&board(&["x"]), minutes(60)).is_err());
        // ... and after a restart.
        let mut storage = reopened(&storage);
        assert_eq!(
            storage.load_at(minutes(60)),
            Loaded::Newer {
                path: storage.main_file()
            }
        );
        assert!(storage.save_at(&board(&["x"]), minutes(60)).is_err());
        assert_eq!(fs::read(storage.main_file()).unwrap(), newer);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_not_taken_for_damaged() {
        let (_dir, storage) = folder_with(2);
        fs::remove_file(storage.main_file()).unwrap();
        fs::create_dir(storage.main_file()).unwrap();
        let mut storage = reopened(&storage);
        assert!(matches!(
            storage.load_at(minutes(60)),
            Loaded::Unreadable { .. }
        ));
        assert!(storage.save_at(&board(&["x"]), minutes(60)).is_err());
        assert!(storage.main_file().is_dir());
    }

    #[test]
    fn nothing_is_saved_before_the_file_was_opened() {
        let (_dir, storage) = folder_with(1);
        assert!(reopened(&storage).save(&board(&["x"])).is_err());
    }

    #[test]
    fn saves_shortly_after_each_other_share_one_copy() {
        let (_dir, mut storage) = folder_with(2);
        for seconds in 0..60 {
            let now = minutes(20) + time::Duration::seconds(seconds);
            storage.save_at(&board(&["typing"]), now).unwrap();
        }
        assert_eq!(storage.backups().unwrap().len(), 2);
    }

    #[test]
    fn old_copies_get_fewer_but_reach_back_a_month() {
        let (_dir, mut storage) = folder_with(0);
        let mut now = START;
        // Forty days of two hours of work, with a save every five minutes.
        for day in 0..40 {
            for save in 0..24 {
                now = START + time::Duration::days(day) + time::Duration::minutes(save * 5);
                storage.save_at(&board(&["x"]), now).unwrap();
            }
        }
        let backups = storage.backups().unwrap();
        assert!((35..=45).contains(&backups.len()), "{}", backups.len());
        let oldest = now - backups[0].0;
        assert!((29..=30).contains(&oldest.whole_days()), "{oldest}");
    }

    #[test]
    fn a_failed_copy_does_not_stop_the_save_but_is_reported() {
        let (_dir, mut storage) = folder_with(1);
        fs::write(storage.backup_dir(), b"a file where the folder should be").unwrap();
        let saved = storage.save_at(&board(&["x"]), minutes(60)).unwrap();
        assert!(saved.backup_problem.is_some());
        let bytes = fs::read(storage.main_file()).unwrap();
        assert_eq!(board::read(&bytes), Content::Good(board(&["x"])));
    }

    /// The names of the copies made before an import, and of all others.
    fn copies_by_kind(storage: &Storage) -> (Vec<String>, Vec<String>) {
        files(&storage.backup_dir())
            .into_iter()
            .partition(|name| name.starts_with("before-import-"))
    }

    #[test]
    fn a_copy_can_be_kept_right_after_another_one() {
        let (_dir, storage) = folder_with(2);
        let saved = fs::read(storage.main_file()).unwrap();
        let (_, ordinary) = copies_by_kind(&storage);
        for seconds in 1..=2 {
            let now = minutes(10) + time::Duration::seconds(seconds);
            let content = board(&["typed just now"]);
            storage.keep_copy_at(&content, now).unwrap();
            let (made, copy) = storage.backups().unwrap().pop().unwrap();
            assert_eq!(made, now);
            assert_eq!(
                board::read(&fs::read(copy).unwrap()),
                Content::Good(content)
            );
        }
        let (kept, others) = copies_by_kind(&storage);
        // App 0.2.0 only knows, opens and removes files with a name like that of the others.
        assert_eq!(
            kept,
            [
                "before-import-2026-12-29T12-10-01-000Z.json",
                "before-import-2026-12-29T12-10-02-000Z.json"
            ]
        );
        assert_eq!(others, ordinary);
        assert_eq!(fs::read(storage.main_file()).unwrap(), saved);
    }

    #[test]
    fn copies_from_before_an_import_stay_a_month_and_take_no_place_from_the_others() {
        let (_dir, mut storage) = folder_with(1);
        let (_plain_dir, mut plain) = folder_with(1);
        let imports: Vec<_> = (0..15).map(|count| minutes(10 + count)).collect();
        for now in &imports {
            storage.keep_copy_at(&board(&["before"]), *now).unwrap();
        }
        // Two hours of work on every day, with a save every five minutes.
        for day in 0..32 {
            for save in 5..29 {
                let now = START + time::Duration::days(day) + time::Duration::minutes(save * 5);
                storage.save_at(&board(&["x"]), now).unwrap();
                plain.save_at(&board(&["x"]), now).unwrap();
                let (kept, others) = copies_by_kind(&storage);
                let young = imports
                    .iter()
                    .filter(|made| now - **made <= time::Duration::days(30));
                assert_eq!(kept.len(), young.count(), "on day {day}");
                assert_eq!(others, files(&plain.backup_dir()));
            }
        }
        assert!(copies_by_kind(&storage).0.is_empty());
    }

    #[test]
    fn a_new_import_removes_only_copies_from_before_an_import_that_are_too_old() {
        let (_dir, storage) = folder_with(15);
        let (_, ordinary) = copies_by_kind(&storage);
        // The clock was put back, so all others seem to be newer.
        for days in [-60, -31, 0] {
            let now = START + time::Duration::days(days);
            storage.keep_copy_at(&board(&["x"]), now).unwrap();
            let (kept, others) = copies_by_kind(&storage);
            assert!(kept.contains(&format!("before-import-{}.json", file_stamp(now))));
            assert_eq!(others, ordinary);
        }
        assert_eq!(copies_by_kind(&storage).0.len(), 1);
    }

    #[test]
    fn the_newest_good_copy_opens_whichever_kind_it_is() {
        let opened = |storage: &Storage| match reopened(storage).load_at(minutes(90)) {
            Loaded::Ready {
                board: Some(found),
                notice: Some(Notice::Restored { copy_from, .. }),
            } => (found, copy_from),
            other => panic!("not restored: {other:?}"),
        };
        for content in [None, Some("{ damaged")] {
            let (_dir, mut storage) = folder_with(2);
            let lose_main_file = |storage: &Storage| match content {
                None => fs::remove_file(storage.main_file()).unwrap(),
                Some(text) => fs::write(storage.main_file(), text).unwrap(),
            };
            let before = board(&["before the import"]);
            storage.keep_copy_at(&before, minutes(30)).unwrap();
            lose_main_file(&storage);
            assert_eq!(opened(&storage), (before, unix_millis(minutes(30))));

            for (count, title) in ["imported", "later"].into_iter().enumerate() {
                let now = minutes(40 + count as i64 * 10);
                storage.save_at(&board(&[title]), now).unwrap();
            }
            lose_main_file(&storage);
            let expected = (board(&["imported"]), unix_millis(minutes(50)));
            assert_eq!(opened(&storage), expected);
        }
    }

    #[test]
    fn a_copy_that_cannot_be_kept_is_reported() {
        let (_dir, storage) = folder_with(1);
        fs::write(storage.backup_dir(), b"a file where the folder should be").unwrap();
        let problem = storage
            .keep_copy_at(&board(&["x"]), minutes(60))
            .unwrap_err();
        assert!(problem.contains("backups"), "{problem}");
    }

    #[test]
    fn there_is_no_copy_when_the_app_may_not_save() {
        let (_dir, storage) = folder_with(1);
        // Not opened yet.
        assert!(reopened(&storage).keep_copy(&board(&["x"])).is_err());
        // Replaced by a newer version of the app, before or after the start.
        fs::write(storage.main_file(), br#"{"version":99}"#).unwrap();
        assert!(storage.keep_copy(&board(&["x"])).is_err());
        let mut storage = reopened(&storage);
        storage.load_at(minutes(60));
        assert!(storage.keep_copy(&board(&["x"])).is_err());
        assert!(!storage.backup_dir().exists());
    }

    #[test]
    fn the_folder_with_copies_is_given_only_when_there_are_any() {
        let (_dir, storage) = folder_with(1);
        assert!(storage.copies().is_err());
        let (_dir, storage) = folder_with(2);
        assert_eq!(storage.copies().unwrap(), storage.backup_dir());
    }

    /// Runs only as the child process of the test below.
    #[test]
    fn save_until_killed() {
        let Ok(dir) = std::env::var("SAVE_UNTIL_KILLED") else {
            return;
        };
        let mut storage = Storage::new(dir.into());
        storage.load();
        for count in 0.. {
            let titles = vec!["x".repeat(500 + count % 500); 400];
            let titles: Vec<_> = titles.iter().map(String::as_str).collect();
            storage.save(&board(&titles)).unwrap();
        }
    }

    #[test]
    fn a_process_that_is_killed_while_saving_leaves_a_whole_file() {
        let dir = TempDir::new().unwrap();
        for round in 0..12 {
            let mut child = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "storage::tests::save_until_killed"])
                .env("SAVE_UNTIL_KILLED", dir.path())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            let file = dir.path().join("board.json");
            while !file.exists() {
                thread::sleep(Duration::from_millis(5));
            }
            thread::sleep(Duration::from_millis(40 + round * 7));
            assert!(child.try_wait().unwrap().is_none(), "it stopped by itself");
            child.kill().unwrap();
            child.wait().unwrap();
            let bytes = fs::read(&file).unwrap();
            assert!(matches!(board::read(&bytes), Content::Good(_)));
        }
    }
}
