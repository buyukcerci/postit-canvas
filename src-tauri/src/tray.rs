//! The icon in the system tray, and ending the app from there.

use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::Duration;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use crate::icon;
use crate::show_window;

/// The page saves within 5 seconds, or shows the window and leaves it to the user. After this
/// time it is taken for dead.
const PAGE_PATIENCE: Duration = Duration::from_secs(10);

/// Whether there is an icon that can bring a hidden window back.
pub struct HasTray(pub bool);

pub fn create(app: &AppHandle) -> tauri::Result<bool> {
    // Many Linux desktops show no tray icon and do not say so. There the window
    // must not be hidden, because nothing could bring it back.
    if !cfg!(any(windows, target_os = "macos")) {
        return Ok(false);
    }
    let open = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Postit Canvas")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app),
            "quit" => ask_page_to_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });
    #[cfg(windows)]
    let drawn = icon::tray_pixels(app).and_then(icon::load);
    #[cfg(not(windows))]
    let drawn = None;
    if let Some(icon) = drawn.or_else(|| app.default_window_icon().cloned()) {
        tray = tray.icon(icon);
    }
    let tray = tray.build(app)?;
    #[cfg(windows)]
    icon::keep_tray_sharp(&tray);
    #[cfg(not(windows))]
    drop(tray);
    Ok(true)
}

/// Counts the requests to quit and the answers of the page.
#[derive(Default)]
pub struct QuitRequests(AtomicU64);

impl QuitRequests {
    fn start(&self) -> u64 {
        self.0.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// The page is alive and the user decides now.
    pub fn answered(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }

    fn is_open(&self, request: u64) -> bool {
        self.0.load(Ordering::SeqCst) == request
    }
}

/// The page saves the last changes and then ends the app. Without a working page the app just ends.
fn ask_page_to_quit(app: &AppHandle) {
    let request = app.state::<QuitRequests>().start();
    if app.emit_to("main", "quit", ()).is_err() {
        app.exit(0);
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(PAGE_PATIENCE);
        if app.state::<QuitRequests>().is_open(request) {
            app.exit(0);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_latest_request_without_an_answer_is_open() {
        let requests = QuitRequests::default();
        let first = requests.start();
        assert!(requests.is_open(first));
        requests.answered();
        assert!(!requests.is_open(first));
        let second = requests.start();
        assert!(!requests.is_open(first));
        assert!(requests.is_open(second));
    }
}
