mod board;
mod look;
mod settings;
mod storage;
mod transfer;
mod tray;

use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use board::BoardFile;
use look::Look;
use serde::Serialize;
use settings::{Settings, SettingsFile};
use storage::{Loaded, Saved, Storage};
use tauri::async_runtime::channel;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, State, Url, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, FilePath};
use transfer::Import;
use tray::{HasTray, QuitRequests};

/// Puts all data of the app in another folder, for tests and trial runs.
const DATA_DIR_VARIABLE: &str = "POSTIT_CANVAS_DATA_DIR";

type SharedStorage = Mutex<Storage>;

// `async` moves the disk work off the thread that draws the window.
#[tauri::command(async)]
fn load_board(storage: State<SharedStorage>) -> Loaded {
    lock(&storage).load()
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

/// Remembers the settings and applies the look to the parts of the window outside the page.
#[tauri::command(async)]
fn save_settings(
    window: WebviewWindow,
    file: State<SettingsFile>,
    settings: Settings,
) -> Result<(), String> {
    window
        .set_theme(settings.look.map(Look::theme))
        .and_then(|()| paint_background(&window, settings.look))
        .map_err(|error| error.to_string())?;
    file.write(&settings).map_err(|error| error.to_string())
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
) -> Result<Option<PathBuf>, String> {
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
    transfer::export(&board, &path, now)?;
    Ok(Some(path))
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
    let path = chosen_path(answered.recv().await)?;
    Ok(path.map(|path| ChosenImport {
        name: path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        import: transfer::open(&path),
    }))
}

#[derive(Serialize)]
struct ChosenImport {
    name: String,
    #[serde(flatten)]
    import: Import,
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
    storage
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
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
        .invoke_handler(tauri::generate_handler![
            load_board,
            save_board,
            load_settings,
            save_settings,
            hide_to_tray,
            show_page,
            export_board,
            choose_import,
            keep_copy
        ])
        .setup(move |app| {
            let data_dir = match &other_dir {
                Some(dir) => dir.clone(),
                None => app.path().app_data_dir()?,
            };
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
    fn the_window_only_opens_its_own_pages() {
        let opens = |url: &str| is_own_page(&Url::parse(url).unwrap());
        assert!(opens("http://tauri.localhost/"));
        assert!(opens("tauri://localhost/index.html"));
        assert!(!opens("https://example.com/"));
        assert!(!opens("https://tauri.localhost.example.com/"));
        assert!(!opens("file:///C:/notes.html"));
    }
}
