//! EndZone Tauri shell. Commands, events, settings store and the polling loop.
//! All decision logic lives in `endzone-core`.

#[tauri::command]
fn core_version() -> &'static str {
    endzone_core::VERSION
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![core_version])
        .run(tauri::generate_context!())
        .expect("error while running EndZone");
}
