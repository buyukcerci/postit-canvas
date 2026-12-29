fn main() {
    // Listing the commands here makes them forbidden unless a capability allows them.
    let commands =
        tauri_build::AppManifest::new().commands(&["load_board", "save_board", "set_look"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("the Tauri build step failed");
}
