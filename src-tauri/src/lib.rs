mod board;
#[cfg(windows)]
mod icon;
mod look;
mod photos;
mod picture;
mod settings;
mod sha256;
mod storage;
mod transfer;
mod tray;

use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::thread;

use board::BoardFile;
use look::Look;
use photos::{PhotoName, PhotoStore, PreviewSize};
use picture::Problem;
use serde::Serialize;
use serde_json::{Map, Value};
use settings::{Settings, SettingsFile};
use storage::{Loaded, Saved, Storage};
use tauri::async_runtime::{channel, spawn_blocking};
use tauri::http::{self, header};
use tauri::ipc::{InvokeBody, Request};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, State, Url, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, FilePath};
use transfer::Import;
use tray::{HasTray, QuitRequests};

/// Puts all data of the app in another folder, for tests and trial runs.
const DATA_DIR_VARIABLE: &str = "POSTIT_CANVAS_DATA_DIR";

type SharedStorage = Mutex<Storage>;

/// The file that the user has chosen for an import, for its photos. The page never names a path.
#[derive(Default)]
struct ChosenFile(Mutex<Option<PathBuf>>);

// `async` moves the disk work off the thread that draws the window.
#[tauri::command(async)]
fn load_board(app: AppHandle, storage: State<SharedStorage>) -> Loaded {
    let loaded = lock(&storage).load();
    // Right after a good start nothing can come back with Undo. After any other one it is
    // not certain what is still of use.
    let is_good = matches!(
        loaded,
        Loaded::Ready {
            board: Some(_),
            notice: None
        }
    );
    if is_good {
        thread::spawn(move || {
            let used = lock(&app.state::<SharedStorage>()).used_photos();
            if let Some(used) = used {
                app.state::<PhotoStore>().remove_unused(&used);
            }
        });
    }
    loaded
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
enum AddedPhoto {
    Ready { file: String },
    Foreign,
    Damaged,
    TooLarge,
}

/// Keeps a picture, which comes as the plain bytes of its file.
#[tauri::command(async)]
fn add_photo(request: Request, photos: State<PhotoStore>) -> Result<AddedPhoto, String> {
    Ok(match photos.add(raw_body(&request)?)? {
        Ok(name) => AddedPhoto::Ready {
            file: name.as_str().into(),
        },
        Err(Problem::Foreign) => AddedPhoto::Foreign,
        Err(Problem::Damaged) => AddedPhoto::Damaged,
        Err(Problem::TooLarge) => AddedPhoto::TooLarge,
    })
}

/// Keeps a small version of a photo, which the page has made. The headers say of which one.
#[tauri::command(async)]
fn save_preview(request: Request, photos: State<PhotoStore>) -> Result<(), String> {
    let header = |name| request.headers().get(name)?.to_str().ok();
    let name = header("photo").and_then(PhotoName::parse);
    let size = header("size").and_then(PreviewSize::parse);
    let (Some(name), Some(size)) = (name, size) else {
        return Err("it is not said of which photo this is".into());
    };
    photos.save_preview(&name, size, raw_body(&request)?)
}

fn raw_body<'a>(request: &'a Request) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("a file is needed here".into()),
    }
}

/// Answers the addresses of the pictures in the page. Without a picture the answer is empty
/// and not an error, which would only fill the log of the page.
fn show_photo(photos: &PhotoStore, request: &http::Request<Vec<u8>>) -> http::Response<Vec<u8>> {
    let mut answer = http::Response::builder()
        // The files are here already. The web view need not keep copies of them.
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    // The page has to read the pictures to make small versions of them.
    if let Some(origin) = request.headers().get(header::ORIGIN)
        && let Ok(url) = Url::parse(origin.to_str().unwrap_or_default())
        && is_own_page(&url)
    {
        answer = answer.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    }
    let picture = photos.at_address(request.uri().path());
    if let Some((_, kind)) = &picture {
        answer = answer.header(header::CONTENT_TYPE, kind.media_type());
    }
    let bytes = picture.map(|(bytes, _)| bytes).unwrap_or_default();
    answer.body(bytes).expect("all headers are valid")
}

#[tauri::command(async)]
fn save_board(storage: State<SharedStorage>, board: BoardFile) -> Result<Saved, String> {
    lock(&storage).save(&board)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoadedSettings {
    settings: Settings,
    has_tray: bool,
}

#[tauri::command(async)]
fn load_settings(file: State<SettingsFile>, has_tray: State<HasTray>) -> LoadedSettings {
    LoadedSettings {
        settings: file.read(),
        has_tray: has_tray.0,
    }
}

/// Remembers what was chosen and applies the look to the parts of the window outside the page.
#[tauri::command(async)]
fn change_settings(
    window: WebviewWindow,
    file: State<SettingsFile>,
    change: Map<String, Value>,
) -> Result<(), String> {
    if let Some(look) = change.get("look") {
        let look: Option<Look> =
            serde_json::from_value(look.clone()).map_err(|error| error.to_string())?;
        window
            .set_theme(look.map(Look::theme))
            .and_then(|()| paint_background(&window, look))
            .map_err(|error| error.to_string())?;
    }
    file.change(change)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn hide_to_tray(window: WebviewWindow, has_tray: State<HasTray>) -> Result<(), String> {
    if !has_tray.0 {
        return Err("there is no tray icon to bring the window back".into());
    }
    window.hide().map_err(|error| error.to_string())
}

/// For a page that has to ask the user something before the app ends.
#[tauri::command(async)]
fn show_page(app: AppHandle, quit: State<QuitRequests>) {
    quit.answered();
    show_window(&app);
}

/// Asks for a place for the zip file. Without an answer nothing happens and there is no path.
#[tauri::command]
async fn export_board(
    window: WebviewWindow,
    board: BoardFile,
    utc_offset_minutes: i32,
) -> Result<Option<Exported>, String> {
    let now = transfer::local_time(utc_offset_minutes);
    let (answer, mut answered) = channel(1);
    window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export notes")
        .set_file_name(transfer::suggested_name(now))
        .add_filter("Zip file", &["zip"])
        .save_file(move |path| drop(answer.try_send(path)));
    let Some(path) = chosen_path(answered.recv().await)? else {
        return Ok(None);
    };
    in_background(move || {
        let missing = transfer::export(&board, &window.state::<PhotoStore>(), &path, now)?;
        Ok(Some(Exported { path, missing }))
    })
    .await
}

#[derive(Serialize)]
struct Exported {
    path: PathBuf,
    /// The names of the photos that could not be exported.
    missing: Vec<String>,
}

/// For work on large files, which would keep other commands waiting.
async fn in_background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    spawn_blocking(work)
        .await
        .unwrap_or_else(|error| Err(error.to_string()))
}

/// Asks for a file and reads it. Nothing is changed by that. With `older_copy` the
/// file window starts in the folder with the copies that the app has made.
#[tauri::command]
async fn choose_import(
    window: WebviewWindow,
    storage: State<'_, SharedStorage>,
    older_copy: bool,
) -> Result<Option<ChosenImport>, String> {
    let mut dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Import notes")
        .add_filter("Notes", &["zip", "json"]);
    if older_copy {
        let copies = lock(&storage).copies()?;
        dialog = dialog
            .set_title("Import an older copy")
            .set_directory(copies);
    }
    let (answer, mut answered) = channel(1);
    dialog.pick_file(move |path| drop(answer.try_send(path)));
    let Some(path) = chosen_path(answered.recv().await)? else {
        return Ok(None);
    };
    in_background(move || {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        let chosen = ChosenImport {
            name: name.into_owned(),
            import: transfer::open(&path, &window.state::<PhotoStore>()),
        };
        window.state::<ChosenFile>().set(path);
        Ok(Some(chosen))
    })
    .await
}

#[derive(Serialize)]
struct ChosenImport {
    name: String,
    #[serde(flatten)]
    import: Import,
}

impl ChosenFile {
    fn set(&self, path: PathBuf) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(path);
    }

    fn get(&self) -> Option<PathBuf> {
        let path = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        path.clone()
    }
}

/// Brings the photos of the chosen file here. To be called before its notes are imported:
/// when it fails, nothing may be. Gives the names of those that are neither there nor here.
#[tauri::command]
async fn bring_photos(window: WebviewWindow) -> Result<Vec<String>, String> {
    in_background(move || {
        let path = window.state::<ChosenFile>().get();
        let path = path.ok_or("no file was chosen")?;
        transfer::bring_photos(&path, &window.state::<PhotoStore>())
    })
    .await
}

/// To be called before an import. When it fails, nothing may be imported.
#[tauri::command(async)]
fn keep_copy(storage: State<SharedStorage>, board: BoardFile) -> Result<(), String> {
    lock(&storage).keep_copy(&board)
}

fn chosen_path(answer: Option<Option<FilePath>>) -> Result<Option<PathBuf>, String> {
    let path = answer.flatten().map(FilePath::into_path).transpose();
    path.map_err(|error| error.to_string())
}

fn paint_background(window: &WebviewWindow, chosen: Option<Look>) -> tauri::Result<()> {
    let look = chosen.unwrap_or_else(|| window.theme().map_or(Look::Light, Look::from));
    window.set_background_color(Some(look.background()))
}

/// A panic in an earlier call leaves nothing half done here, so its mark on the lock is ignored.
fn lock(storage: &SharedStorage) -> std::sync::MutexGuard<'_, Storage> {
    storage.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn run() {
    let other_dir = std::env::var_os(DATA_DIR_VARIABLE).map(PathBuf::from);

    let mut context = tauri::generate_context!();
    if let Some(dir) = &other_dir {
        // The app runs once per data folder, so another folder needs another name.
        let identifier = &mut context.config_mut().identifier;
        *identifier = format!("{identifier}.x{:x}", folder_number(dir));
    }

    let app = tauri::Builder::default()
        // Two running apps on one file would overwrite each other's notes. This
        // has to be the first plugin, so that a second start ends before it does anything.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app);
        }))
        // Only for the commands above. The page itself may not open file windows.
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("photo", |context, request, responder| {
            let app = context.app_handle().clone();
            // The pictures are read off the thread that draws the window.
            spawn_blocking(move || {
                responder.respond(show_photo(&app.state::<PhotoStore>(), &request));
            });
        })
        .invoke_handler(tauri::generate_handler![
            load_board,
            save_board,
            add_photo,
            save_preview,
            load_settings,
            change_settings,
            hide_to_tray,
            show_page,
            export_board,
            choose_import,
            bring_photos,
            keep_copy
        ])
        .setup(move |app| {
            let data_dir = match &other_dir {
                Some(dir) => dir.clone(),
                None => app.path().app_data_dir()?,
            };
            // Beside the notes only what cannot be made again.
            let previews = match &other_dir {
                Some(dir) => dir.clone(),
                None => app.path().app_cache_dir()?,
            };
            app.manage(PhotoStore::new(&data_dir, previews.join("previews")));
            app.manage(ChosenFile::default());
            let settings_file = SettingsFile::new(&data_dir);
            let chosen = settings_file.read().look;
            app.manage(settings_file);
            app.manage(QuitRequests::default());
            // Without a tray icon the close button ends the app.
            app.manage(HasTray(tray::create(app.handle()).unwrap_or(false)));
            app.manage(Mutex::new(Storage::new(data_dir)));

            let config = app
                .config()
                .app
                .windows
                .first()
                .expect("tauri.conf.json describes one window")
                .clone();
            let mut window = WebviewWindowBuilder::from_config(app.handle(), &config)?
                .theme(chosen.map(Look::theme))
                // Shown only with the right background, so that nothing white flashes up.
                .visible(false)
                .on_navigation(is_own_page)
                .on_new_window(|_, _| NewWindowResponse::Deny);
            if let Some(dir) = other_dir {
                window = window.data_directory(dir.join("webview"));
            }
            let window = window.build()?;
            paint_background(&window, chosen)?;
            #[cfg(windows)]
            icon::keep_sharp(&window);
            window.show()?;
            window.set_focus()?;
            Ok(())
        })
        .build(context)
        .expect("the app window could not be opened");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            // Lets a save that is being written finish, for example when Windows shuts down.
            drop(lock(&app.state::<SharedStorage>()));
        }
    });
}

/// The same number for every way to write the path of a folder.
fn folder_number(dir: &Path) -> u64 {
    let _ = fs::create_dir_all(dir);
    let mut hasher = DefaultHasher::new();
    fs::canonicalize(dir)
        .unwrap_or_else(|_| dir.to_path_buf())
        .hash(&mut hasher);
    hasher.finish()
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The window shows the app and nothing else.
fn is_own_page(url: &Url) -> bool {
    match (url.scheme(), url.host_str()) {
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")) => true,
        ("http", Some("localhost")) => tauri::is_dev(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_has_one_number_however_its_path_is_written() {
        let dir = tempfile::TempDir::new().unwrap();
        let notes = dir.path().join("notes");
        let number = folder_number(&notes);
        assert_eq!(folder_number(&dir.path().join(".").join("notes")), number);
        assert_ne!(folder_number(dir.path()), number);
    }

    #[test]
    fn the_page_gets_pictures_and_nothing_else() {
        use photos::tests::{add, picture, store};
        let (_dir, photos) = store();
        let name = add(&photos, &picture(1));
        let ask = |path: &str, origin: &str| {
            let request = http::Request::builder()
                .uri(format!("http://photo.localhost{path}"))
                .header(header::ORIGIN, origin)
                .body(vec![])
                .unwrap();
            let answer = show_photo(&photos, &request);
            let header = |name| Some(answer.headers().get(name)?.to_str().unwrap().to_string());
            let kind = header(header::CONTENT_TYPE);
            let reader = header(header::ACCESS_CONTROL_ALLOW_ORIGIN);
            (answer.into_body(), kind, reader)
        };
        let page = "http://tauri.localhost";
        let address = format!("/full/{}", name.as_str());
        let png = Some("image/png".to_string());
        assert_eq!(
            ask(&address, page),
            (picture(1), png.clone(), Some(page.into()))
        );
        assert_eq!(
            ask(&address, "https://example.com"),
            (picture(1), png, None)
        );
        assert_eq!(
            ask("/full/..%2fboard.json", page),
            (vec![], None, Some(page.into()))
        );
    }

    #[test]
    fn the_window_only_opens_its_own_pages() {
        let opens = |url: &str| is_own_page(&Url::parse(url).unwrap());
        assert!(opens("http://tauri.localhost/"));
        assert!(opens("tauri://localhost/index.html"));
        assert!(!opens("https://example.com/"));
        assert!(!opens("https://tauri.localhost.example.com/"));
        assert!(!opens("file:///C:/notes.html"));
    }
}
