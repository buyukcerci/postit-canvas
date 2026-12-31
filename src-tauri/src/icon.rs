//! The pictures in icon.ico. The small ones are drawn separately, so Windows should not have to
//! make them from a larger one.

use std::cell::Cell;

use tauri::image::Image;
use tauri::tray::TrayIcon;
use tauri::utils::platform::WINDOWS_APP_ICON_RESOURCE_ID;
use tauri::{AppHandle, WebviewWindow, WindowEvent};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, HICON, ICON_BIG, IMAGE_ICON, LR_DEFAULTCOLOR, LoadImageW, PostMessageW,
    RegisterWindowMessageW, SendMessageW, WM_APP, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_NCDESTROY,
    WM_SETICON, WM_SETTINGCHANGE,
};
use windows::core::{PCWSTR, w};

const SIZES: [u32; 8] = [16, 20, 24, 32, 40, 48, 64, 256];

/// The picture for a place of so many pixels. Between two sizes Windows makes the larger one smaller.
pub fn load(pixels: f64) -> Option<Image<'static>> {
    Image::from_app_icon_resource(drawn_size(pixels)).ok()
}

/// Gives the window its pictures, now and when the scaling of its screen changes.
pub fn keep_sharp(window: &WebviewWindow) {
    if let Ok(scale) = window.scale_factor() {
        set_for_window(window, scale);
    }
    let same = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::ScaleFactorChanged { scale_factor, .. } = event {
            set_for_window(&same, *scale_factor);
        }
    });
}

/// The small icon is for the title bar. Tauri sets only that one, and without a large one Windows
/// would enlarge it for the taskbar and Alt+Tab. So either both change or none.
fn set_for_window(window: &WebviewWindow, scale: f64) {
    let Some(small) = load(16.0 * scale) else {
        return;
    };
    if set_large(window, drawn_size(32.0 * scale)).is_ok() {
        let _ = window.set_icon(small);
    }
}

fn set_large(window: &WebviewWindow, size: u32) -> tauri::Result<()> {
    let window = window.hwnd()?;
    let name = PCWSTR(WINDOWS_APP_ICON_RESOURCE_ID as usize as *const u16);
    // SAFETY: the window belongs to this thread. Nothing else sets its large icon, so the one
    // that comes back is from here and no longer in use.
    unsafe {
        let program = GetModuleHandleW(None).map_err(tauri::Error::ImageFromResource)?;
        let icon = LoadImageW(
            Some(program.into()),
            name,
            IMAGE_ICON,
            size as i32,
            size as i32,
            LR_DEFAULTCOLOR,
        )
        .map_err(tauri::Error::ImageFromResource)?;
        let kind = Some(WPARAM(ICON_BIG as usize));
        let before = SendMessageW(window, WM_SETICON, kind, Some(LPARAM(icon.0 as isize)));
        if before.0 != 0 {
            let _ = DestroyIcon(HICON(before.0 as _));
        }
    }
    Ok(())
}

/// The size of the tray icon on the main screen, where Windows has the tray.
pub fn tray_pixels(app: &AppHandle) -> Option<f64> {
    let screen = app.primary_monitor().ok()??;
    Some(16.0 * screen.scale_factor())
}

struct TrayWatch {
    app: AppHandle,
    taskbar_created: u32,
    /// The size of the picture that was set last, or 0.
    size: Cell<u32>,
}

/// Asks the window of the tray icon to look at the scaling again.
const LOOK_AGAIN: u32 = WM_APP + 1;

/// Changes the picture when the scaling of the main screen changes. The window of the app cannot
/// tell: it may be hidden, or on another screen. So this listens in the window of the tray icon.
pub fn keep_tray_sharp(tray: &TrayIcon) {
    let Ok(window) = tray.with_inner_tray_icon(|inner| inner.window_handle() as isize) else {
        return;
    };
    // Lives as long as the app, like the tray icon.
    let watch = Box::leak(Box::new(TrayWatch {
        app: tray.app_handle().clone(),
        // SAFETY: only a name goes in and a number comes out.
        taskbar_created: unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) },
        size: Cell::new(0),
    }));
    // SAFETY: the window belongs to this thread, and `watch` is never freed.
    let _ = unsafe {
        SetWindowSubclass(
            HWND(window as _),
            Some(watch_tray),
            0,
            &raw const *watch as usize,
        )
    };
}

unsafe extern "system" fn watch_tray(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    watch: usize,
) -> LRESULT {
    // SAFETY: `keep_tray_sharp` gives a pointer that stays valid, and Windows calls this only on
    // the thread of the window.
    unsafe {
        let watch = &*(watch as *const TrayWatch);
        match message {
            // The taskbar sends its message also when the scaling of the main screen has changed.
            // The picture waits for its turn: these can arrive while the tray icon is being changed.
            WM_DPICHANGED | WM_DISPLAYCHANGE | WM_SETTINGCHANGE => look_again(window),
            _ if message == watch.taskbar_created => look_again(window),
            LOOK_AGAIN => watch.refresh(),
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(window, Some(watch_tray), id);
            }
            _ => {}
        }
        DefSubclassProc(window, message, wparam, lparam)
    }
}

fn look_again(window: HWND) {
    // SAFETY: the message has no pointers.
    let _ = unsafe { PostMessageW(Some(window), LOOK_AGAIN, WPARAM(0), LPARAM(0)) };
}

impl TrayWatch {
    /// The tray keeps its picture unless there is another one for it.
    fn refresh(&self) {
        let Some(pixels) = tray_pixels(&self.app) else {
            return;
        };
        let size = drawn_size(pixels);
        if size == self.size.get() {
            return;
        }
        let (Some(tray), Some(picture)) = (self.app.tray_by_id("main"), load(pixels)) else {
            return;
        };
        if tray.set_icon(Some(picture)).is_ok() {
            self.size.set(size);
        }
    }
}

fn drawn_size(pixels: f64) -> u32 {
    let needed = pixels.round() as u32;
    SIZES
        .into_iter()
        .find(|size| *size >= needed)
        .unwrap_or(256)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_gets_the_picture_of_its_size_or_the_next_larger_one() {
        let sizes = [1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 5.0].map(|scale| drawn_size(16.0 * scale));
        assert_eq!(sizes, [16, 20, 24, 32, 32, 40, 256]);
        assert_eq!(drawn_size(1000.0), 256);
    }

    #[test]
    fn the_icon_file_has_every_size() {
        let file = include_bytes!("../icons/icon.ico");
        // After 6 bytes come 16 for each picture. The first is the width, with 0 for 256.
        let entries = file[6..].chunks(16).take(file[4].into());
        let widths: Vec<u32> = entries
            .map(|entry| if entry[0] == 0 { 256 } else { entry[0].into() })
            .collect();
        assert_eq!(widths, SIZES);
    }
}
