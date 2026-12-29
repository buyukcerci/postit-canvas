mod board;
mod look;
mod storage;

use std::path::PathBuf;
use std::sync::Mutex;

use board::BoardFile;
use look::{Look, LookFile};
use storage::{Loaded, Saved, Storage};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, State, Url, WebviewWindow, WebviewWindowBuilder};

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

/// Applies the look to the parts of the window outside the page and remembers it.
#[tauri::command(async)]
fn set_look(window: WebviewWindow, file: State<LookFile>, look: Look) -> Result<(), String> {
    window
        .set_theme(Some(look.theme()))
        .and_then(|()| window.set_background_color(Some(look.background())))
        .map_err(|error| error.to_string())?;
    file.write(look).map_err(|error| error.to_string())
}

/// A panic in an earlier call leaves nothing half done here, so its mark on the lock is ignored.
fn lock(storage: &SharedStorage) -> std::sync::MutexGuard<'_, Storage> {
    storage
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub fn run() {
    let other_dir = std::env::var_os(DATA_DIR_VARIABLE).map(PathBuf::from);

    let mut builder = tauri::Builder::default();
    if other_dir.is_none() {
        // Two windows on one file would overwrite each other's notes.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app);
        }));
    }
    builder
        .invoke_handler(tauri::generate_handler![load_board, save_board, set_look])
        .setup(move |app| {
            let data_dir = match &other_dir {
                Some(dir) => dir.clone(),
                None => app.path().app_data_dir()?,
            };
            let look_file = LookFile::new(&data_dir);
            // Without a choice the window follows the system.
            let chosen = look_file.read();
            app.manage(look_file);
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
            let look = chosen.unwrap_or_else(|| window.theme().map_or(Look::Light, Look::from));
            window.set_background_color(Some(look.background()))?;
            window.show()?;
            window.set_focus()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the app window could not be opened");
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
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
    fn the_window_only_opens_its_own_pages() {
        let opens = |url: &str| is_own_page(&Url::parse(url).unwrap());
        assert!(opens("http://tauri.localhost/"));
        assert!(opens("tauri://localhost/index.html"));
        assert!(!opens("https://example.com/"));
        assert!(!opens("https://tauri.localhost.example.com/"));
        assert!(!opens("file:///C:/notes.html"));
    }
}
