pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("the app window could not be opened");
}
