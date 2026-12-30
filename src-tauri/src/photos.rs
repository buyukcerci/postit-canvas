//! Keeps the photos: a file for each picture, byte for byte as the user gave it.
//!
//! The name of a file is the hash of its content. So the same picture is kept once, a name
//! never stands for something else, and a damaged file is noticed. The small versions that
//! the canvas draws are in a folder of their own and can be made again at any time.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, BufReader, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::UNIX_EPOCH;

use crate::picture::{self, Kind, Problem};
use crate::sha256::Sha256;
use crate::storage::{UNFINISHED, replace, with_patience};

/// Far more than a phone or a camera makes. It keeps a file from filling the memory.
pub const MAX_BYTES: u64 = 100 * 1024 * 1024;

const HASH_LENGTH: usize = 64;

/// The name of a file in the folder with the photos. Nothing else can be read or written
/// there, whatever a notes file, a zip file or the page asks for.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct PhotoName {
    text: String,
    kind: Kind,
}

impl PhotoName {
    pub fn parse(text: &str) -> Option<Self> {
        let (hash, extension) = text.split_once('.')?;
        let is_hash = hash.len() == HASH_LENGTH
            && hash
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
        let kind = Kind::ALL
            .into_iter()
            .find(|kind| kind.extension() == extension)?;
        is_hash.then(|| Self {
            text: text.into(),
            kind,
        })
    }

    fn new(hash: &str, kind: Kind) -> Self {
        Self {
            text: format!("{hash}.{}", kind.extension()),
            kind,
        }
    }

    pub fn as_str(&self) -> &str {
        &self.text
    }

    pub fn kind(&self) -> Kind {
        self.kind
    }
}

/// The small versions, by the length of their longer side in pixels. src/storage/photos.ts makes them.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PreviewSize {
    Small,
    Large,
}

impl PreviewSize {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "small" => Some(Self::Small),
            "large" => Some(Self::Large),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Small => "small",
            Self::Large => "large",
        }
    }
}

const MAX_PREVIEW_BYTES: usize = 16 * 1024 * 1024;

pub struct PhotoStore {
    dir: PathBuf,
    previews: PathBuf,
    /// What was added or asked for since the start of the app. The page can bring all of it
    /// back with Undo, so these files stay. The lock also lets one change happen at a time.
    in_use: Mutex<HashSet<PhotoName>>,
}

impl PhotoStore {
    pub fn new(data_dir: &Path, previews: PathBuf) -> Self {
        Self {
            dir: data_dir.join("photos"),
            previews,
            in_use: Mutex::default(),
        }
    }

    fn path(&self, name: &PhotoName) -> PathBuf {
        self.dir.join(name.as_str())
    }

    fn lock(&self) -> MutexGuard<'_, HashSet<PhotoName>> {
        self.in_use.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Keeps a picture and gives its name. When this returns, the file is complete on the disk.
    pub fn add(&self, source: impl Read) -> Result<Result<PhotoName, Problem>, String> {
        self.store(source, None)
    }

    /// Keeps a picture that must have this name. Any other content counts as damaged.
    pub fn add_as(
        &self,
        name: &PhotoName,
        source: impl Read,
    ) -> Result<Result<(), Problem>, String> {
        Ok(self.store(source, Some(name))?.map(|_| ()))
    }

    fn store(
        &self,
        source: impl Read,
        expected: Option<&PhotoName>,
    ) -> Result<Result<PhotoName, Problem>, String> {
        let mut in_use = self.lock();
        let unfinished = self.dir.join(format!("photo{UNFINISHED}"));
        let describe = |error: io::Error| format!("{}: {error}", self.dir.display());
        fs::create_dir_all(&self.dir).map_err(describe)?;
        let result = self.write_checked(source, expected, &unfinished);
        if !matches!(result, Ok(Ok(_))) {
            let _ = fs::remove_file(&unfinished);
        }
        let result = result.map_err(describe)?;
        if let Ok(name) = &result {
            in_use.insert(name.clone());
        }
        Ok(result)
    }

    fn write_checked(
        &self,
        source: impl Read,
        expected: Option<&PhotoName>,
        unfinished: &Path,
    ) -> io::Result<Result<PhotoName, Problem>> {
        let mut file = File::create(unfinished)?;
        let hash = match copy_hashed(source, &mut file)? {
            Ok(hash) => hash,
            Err(problem) => return Ok(Err(problem)),
        };
        let kind = match picture::inspect(&mut BufReader::new(File::open(unfinished)?))? {
            Ok(kind) => kind,
            Err(problem) => return Ok(Err(problem)),
        };
        let name = PhotoName::new(&hash, kind);
        if expected.is_some_and(|expected| *expected != name) {
            return Ok(Err(Problem::Damaged));
        }
        if self.is_whole(&name) {
            drop(file);
            fs::remove_file(unfinished)?;
        } else {
            // Without this a power cut could leave the new name with no content.
            file.sync_all()?;
            drop(file);
            replace(unfinished, &self.path(&name))?;
        }
        Ok(Ok(name))
    }

    /// The size of the file, when there is one.
    pub fn size(&self, name: &PhotoName) -> Option<u64> {
        let about = fs::metadata(self.path(name)).ok()?;
        about.is_file().then_some(about.len())
    }

    /// Reads all of the file, because a damaged one can have the right size.
    pub fn is_whole(&self, name: &PhotoName) -> bool {
        with_patience(|| File::open(self.path(name)))
            .and_then(|file| copy_hashed(file, &mut io::sink()))
            .is_ok_and(|hash| hash.is_ok_and(|hash| name.as_str().starts_with(&hash)))
    }

    /// Copies the photo and tells whether it was there and whole.
    pub fn copy_to(&self, name: &PhotoName, target: &mut impl Write) -> io::Result<bool> {
        let Ok(file) = with_patience(|| File::open(self.path(name))) else {
            return Ok(false);
        };
        let hash = copy_hashed(Unreliable(file), target)?;
        Ok(hash.is_ok_and(|hash| name.as_str().starts_with(&hash)))
    }

    /// The whole picture, or nothing when the file is missing or damaged.
    pub fn read(&self, name: &PhotoName) -> Option<Vec<u8>> {
        let mut bytes = Vec::with_capacity(self.size(name)?.min(MAX_BYTES) as usize);
        self.copy_to(name, &mut bytes).ok()?.then_some(bytes)
    }

    /// Says that the page shows these photos from now on, so they stay until the app ends.
    pub fn keep<'a>(&self, names: impl IntoIterator<Item = &'a PhotoName>) {
        self.lock().extend(names.into_iter().cloned());
    }

    /// Takes back photos that were stored a moment ago for something that did not happen.
    pub fn forget(&self, names: &[PhotoName]) {
        let mut in_use = self.lock();
        for name in names {
            in_use.remove(name);
            let _ = fs::remove_file(self.path(name));
        }
    }

    /// Removes the photos that nothing refers to. Files with other names are not from the app and stay.
    pub fn remove_unused(&self, used: &HashSet<PhotoName>) {
        let in_use = self.lock();
        for file in files_in(&self.dir) {
            let is_unused = match PhotoName::parse(&file) {
                Some(name) => !used.contains(&name) && !in_use.contains(&name),
                None => file == format!("photo{UNFINISHED}"),
            };
            if is_unused {
                let _ = fs::remove_file(self.dir.join(file));
            }
        }
        for file in files_in(&self.previews) {
            let photo = file
                .split_once('-')
                .and_then(|(name, _)| PhotoName::parse(name));
            if photo.is_some_and(|name| self.size(&name).is_none()) {
                let _ = fs::remove_file(self.previews.join(file));
            }
        }
    }

    /// What the page asks for with an address: "/full/" or the size of a small version, and
    /// the name of a photo. No other address leads to a file.
    pub fn at_address(&self, path: &str) -> Option<(Vec<u8>, Kind)> {
        let (size, name) = path.strip_prefix('/')?.split_once('/')?;
        let name = PhotoName::parse(name)?;
        if size == "full" {
            return Some((self.read(&name)?, name.kind()));
        }
        let bytes = self.preview(&name, PreviewSize::parse(size)?)?;
        let kind = Kind::of(&bytes)?;
        Some((bytes, kind))
    }

    fn preview_path(&self, name: &PhotoName, size: PreviewSize) -> PathBuf {
        self.previews
            .join(format!("{}-{}", name.as_str(), size.name()))
    }

    /// Changes when the file of the photo does. A small version must not hide that the
    /// photo itself is lost, so it only counts together with the file it was made from.
    fn stamp(&self, name: &PhotoName) -> Option<[u8; 16]> {
        let about = fs::metadata(self.path(name)).ok()?;
        let changed = about.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
        let mut stamp = [0; 16];
        stamp[..8].copy_from_slice(&about.len().to_le_bytes());
        stamp[8..].copy_from_slice(&(changed.as_millis() as u64).to_le_bytes());
        Some(stamp)
    }

    /// The small version, when there is one that belongs to the photo as it is now.
    pub fn preview(&self, name: &PhotoName, size: PreviewSize) -> Option<Vec<u8>> {
        let stamp = self.stamp(name)?;
        let bytes = fs::read(self.preview_path(name, size)).ok()?;
        Some(bytes.strip_prefix(&stamp)?.to_vec())
    }

    pub fn save_preview(
        &self,
        name: &PhotoName,
        size: PreviewSize,
        bytes: &[u8],
    ) -> Result<(), String> {
        if bytes.len() > MAX_PREVIEW_BYTES || Kind::of(bytes).is_none() {
            return Err("this is not a small picture".into());
        }
        let _lock = self.lock();
        let stamp = self.stamp(name).ok_or("there is no such photo")?;
        let path = self.preview_path(name, size);
        // A half-written one would be drawn as it is, but it costs nothing to make it again.
        fs::create_dir_all(&self.previews)
            .and_then(|()| crate::storage::write_whole(&path, &[&stamp, bytes].concat()))
            .map_err(|error| format!("{}: {error}", path.display()))
    }
}

/// A file that counts as damaged when it cannot be read. Only a problem with the place
/// that it is copied to is then an error.
struct Unreliable(File);

impl Read for Unreliable {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.0.read(buffer).map_err(|error| match error.kind() {
            ErrorKind::Interrupted => error,
            _ => ErrorKind::InvalidData.into(),
        })
    }
}

/// Copies up to the largest size and gives the hash of all of it.
fn copy_hashed(
    mut source: impl Read,
    target: &mut impl Write,
) -> io::Result<Result<String, Problem>> {
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 256 * 1024];
    let mut left = MAX_BYTES;
    loop {
        let length = match source.read(&mut buffer) {
            Ok(0) => return Ok(Ok(hasher.finish())),
            Ok(length) => length,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) if picture::is_damage(&error) => return Ok(Err(Problem::Damaged)),
            Err(error) => return Err(error),
        };
        let Some(rest) = left.checked_sub(length as u64) else {
            return Ok(Err(Problem::TooLarge));
        };
        left = rest;
        hasher.update(&buffer[..length]);
        target.write_all(&buffer[..length])?;
    }
}

fn files_in(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .collect()
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::picture::tests::png;
    use tempfile::TempDir;

    pub fn store() -> (TempDir, PhotoStore) {
        let dir = TempDir::new().unwrap();
        let store = PhotoStore::new(dir.path(), dir.path().join("previews"));
        (dir, store)
    }

    /// Pictures that differ in their content.
    pub fn picture(number: u32) -> Vec<u8> {
        png(100 + number, 100)
    }

    pub fn add(store: &PhotoStore, bytes: &[u8]) -> PhotoName {
        store.add(bytes).unwrap().unwrap()
    }

    /// As after a new start of the app.
    pub fn reopened(store: &PhotoStore) -> PhotoStore {
        PhotoStore {
            dir: store.dir.clone(),
            previews: store.previews.clone(),
            in_use: Mutex::default(),
        }
    }

    #[test]
    fn a_photo_is_kept_byte_for_byte_and_only_once() {
        let (_dir, store) = store();
        let name = add(&store, &picture(1));
        assert_eq!(store.read(&name).unwrap(), picture(1));
        assert_eq!(fs::read(store.path(&name)).unwrap(), picture(1));
        assert_eq!(add(&store, &picture(1)), name);
        assert_ne!(add(&store, &picture(2)), name);
        assert_eq!(files_in(&store.dir).len(), 2);
        assert_eq!(store.size(&name), Some(picture(1).len() as u64));
    }

    #[test]
    fn what_is_no_whole_picture_leaves_nothing_behind() {
        let (_dir, store) = store();
        assert_eq!(store.add(&b"hello"[..]).unwrap(), Err(Problem::Foreign));
        let cut = &picture(1)[..40];
        assert_eq!(store.add(cut).unwrap(), Err(Problem::Damaged));
        assert_eq!(store.add(io::repeat(0)).unwrap(), Err(Problem::TooLarge));
        assert!(files_in(&store.dir).is_empty());
    }

    #[test]
    fn a_photo_that_cannot_be_written_is_reported() {
        let (dir, store) = store();
        fs::write(
            dir.path().join("photos"),
            "a file in the place of the folder",
        )
        .unwrap();
        let problem = store.add(&picture(1)[..]).unwrap_err();
        assert!(problem.contains("photos"), "{problem}");
    }

    #[test]
    fn a_name_stands_for_one_content_only() {
        let (_dir, store) = store();
        let name = add(&store, &picture(1));
        store.forget(std::slice::from_ref(&name));
        assert_eq!(store.size(&name), None);
        assert_eq!(
            store.add_as(&name, &picture(2)[..]).unwrap(),
            Err(Problem::Damaged)
        );
        assert_eq!(store.size(&name), None);
        assert_eq!(store.add_as(&name, &picture(1)[..]).unwrap(), Ok(()));
        assert_eq!(store.read(&name).unwrap(), picture(1));
    }

    #[test]
    fn a_damaged_file_is_not_shown_and_adding_the_picture_again_repairs_it() {
        let (_dir, store) = store();
        let name = add(&store, &picture(1));
        for damaged in [&picture(1)[..50], b"", &picture(2)] {
            fs::write(store.path(&name), damaged).unwrap();
            assert_eq!(store.read(&name), None);
            assert!(!store.copy_to(&name, &mut Vec::new()).unwrap());
            assert_eq!(add(&store, &picture(1)), name);
            assert_eq!(store.read(&name).unwrap(), picture(1));
        }
        fs::remove_file(store.path(&name)).unwrap();
        assert_eq!(store.read(&name), None);
    }

    #[test]
    fn no_other_name_reaches_a_file() {
        let hash = "0123456789abcdef".repeat(4);
        assert!(PhotoName::parse(&format!("{hash}.jpg")).is_some());
        for wrong in [
            "".to_string(),
            hash.clone(),
            format!("{hash}.exe"),
            format!("{hash}.JPG"),
            format!("{hash}.jpg.exe"),
            format!("{hash}.jpg/"),
            format!("{hash}.jpg:stream"),
            format!("../{hash}.jpg"),
            format!("{}.jpg", hash.to_uppercase()),
            format!("{}.jpg", &hash[1..]),
            format!("..\\{}.jpg", &hash[3..]),
            format!("C:\\{}.jpg", &hash[3..]),
            "../board.json".into(),
        ] {
            assert_eq!(PhotoName::parse(&wrong), None, "{wrong}");
        }
    }

    #[test]
    fn only_photos_that_nothing_uses_are_removed() {
        let (_dir, store) = store();
        let names: Vec<_> = (0..4).map(|number| add(&store, &picture(number))).collect();
        for name in &names {
            store
                .save_preview(name, PreviewSize::Small, &picture(9))
                .unwrap();
        }
        fs::write(store.dir.join("holiday.jpg"), "from the user").unwrap();
        fs::write(store.dir.join("photo.unfinished"), "from a crash").unwrap();

        // Everything that was added since the start can come back with Undo.
        store.remove_unused(&HashSet::new());
        assert_eq!(files_in(&store.dir).len(), 5);

        let store = reopened(&store);
        store.keep([&names[1]]);
        assert_eq!(add(&store, &picture(2)), names[2]);
        store.remove_unused(&HashSet::from([names[0].clone()]));
        let mut left = files_in(&store.dir);
        left.sort();
        let mut expected: Vec<_> = names[..3].iter().map(|name| name.as_str()).collect();
        expected.push("holiday.jpg");
        expected.sort();
        assert_eq!(left, expected);
        assert_eq!(files_in(&store.previews).len(), 3);
    }

    #[test]
    fn a_small_version_counts_only_as_long_as_its_photo_is_the_same() {
        let (_dir, store) = store();
        let name = add(&store, &picture(1));
        assert_eq!(store.preview(&name, PreviewSize::Small), None);
        store
            .save_preview(&name, PreviewSize::Small, &picture(9))
            .unwrap();
        assert_eq!(
            store.preview(&name, PreviewSize::Small).unwrap(),
            picture(9)
        );
        assert_eq!(store.preview(&name, PreviewSize::Large), None);
        // Adding the same picture again is no reason to make it anew.
        add(&store, &picture(1));
        assert!(store.preview(&name, PreviewSize::Small).is_some());

        assert!(
            store
                .save_preview(&name, PreviewSize::Large, b"<svg/>")
                .is_err()
        );
        fs::write(store.path(&name), "damaged").unwrap();
        assert_eq!(store.preview(&name, PreviewSize::Small), None);
        fs::remove_file(store.path(&name)).unwrap();
        assert_eq!(store.preview(&name, PreviewSize::Small), None);
        assert!(
            store
                .save_preview(&name, PreviewSize::Small, &picture(9))
                .is_err()
        );
    }

    #[test]
    fn an_address_of_the_page_leads_to_photos_only() {
        let (dir, store) = store();
        fs::write(dir.path().join("board.json"), "{}").unwrap();
        let name = add(&store, &picture(1));
        store
            .save_preview(&name, PreviewSize::Small, &picture(9))
            .unwrap();
        let name = name.as_str();
        assert_eq!(
            store.at_address(&format!("/full/{name}")),
            Some((picture(1), Kind::Png))
        );
        assert_eq!(
            store.at_address(&format!("/small/{name}")),
            Some((picture(9), Kind::Png))
        );
        for wrong in [
            format!("/large/{name}"),
            format!("/other/{name}"),
            format!("/{name}"),
            format!("//full/{name}"),
            format!("/full/../photos/{name}"),
            format!("/full/%2e%2e/{name}"),
            "/full/../board.json".into(),
            "/full/board.json".into(),
            "/".into(),
            "".into(),
        ] {
            assert_eq!(store.at_address(&wrong), None, "{wrong}");
        }
    }

    /// Runs only as the child process of the test below.
    #[test]
    fn add_until_killed() {
        let Ok(dir) = std::env::var("ADD_UNTIL_KILLED") else {
            return;
        };
        let store = PhotoStore::new(Path::new(&dir), Path::new(&dir).join("previews"));
        for number in 0.. {
            let mut bytes = picture(number);
            bytes.resize(2_000_000, number as u8);
            add(&store, &bytes);
        }
    }

    #[test]
    fn a_process_that_is_killed_while_adding_leaves_only_whole_photos() {
        let (dir, store) = store();
        for round in 0..6 {
            let mut child = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "photos::tests::add_until_killed"])
                .env("ADD_UNTIL_KILLED", dir.path())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            while files_in(&store.dir)
                .iter()
                .all(|file| PhotoName::parse(file).is_none())
            {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            std::thread::sleep(std::time::Duration::from_millis(40 + round * 17));
            assert!(child.try_wait().unwrap().is_none(), "it stopped by itself");
            child.kill().unwrap();
            child.wait().unwrap();
            for name in files_in(&store.dir)
                .iter()
                .filter_map(|file| PhotoName::parse(file))
            {
                assert!(store.read(&name).is_some(), "{name:?}");
                fs::remove_file(store.path(&name)).unwrap();
            }
        }
    }
}
