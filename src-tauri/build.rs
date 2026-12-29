fn main() {
    // Listing the commands here makes them forbidden unless a capability allows them.
    let commands = tauri_build::AppManifest::new().commands(&[
        "load_board",
        "save_board",
        "load_settings",
        "save_settings",
        "hide_to_tray",
        "show_page",
        "export_board",
        "choose_import",
        "keep_copy",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("the Tauri build step failed");
}
