//! Declares the app's own IPC commands so Tauri's ACL covers them: a command is callable only
//! from a window whose capability grants its `allow-<command>` permission
//! (see `capabilities/`: `default.json` grants the shared ones, `desktop.json` the provider
//! window and `mobile.json` the phone bridge and the Android APK updater, all to the main window
//! only).
//! Keep this list, `generate_handler!` in `src/lib.rs` and the capability in sync; the
//! `security` tests in `src/lib.rs` fail when they drift.

const COMMANDS: &[&str] = &[
    "get_snapshot",
    "engine_command",
    "get_settings",
    "save_settings",
    "set_secret",
    "retry_data",
    "list_sources",
    "add_stream_url",
    "read_manifest",
    "read_channel_streams",
    "add_addon_stream",
    "read_tuner",
    "import_m3u",
    "add_channel",
    "remove_source",
    "assign_source",
    "try_mirror",
    "find_another_stream",
    "watch_game",
    "list_linear_channels",
    "watch_channel",
    "open_external",
    "open_provider_window",
    "mobile_media",
    "android_check_app_update",
    "android_download_app_update",
    "android_install_app_update",
    "android_can_install_packages",
    "android_open_install_permission_settings",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
    compile_vision_ocr();
}

/// macOS scorebug text uses Vision. The Windows build calls `Windows.Media.Ocr` instead,
/// and other targets keep the core's built-in reader.
fn compile_vision_ocr() {
    println!("cargo:rerun-if-changed=src/ocr_vision.m");
    let target = std::env::var("TARGET").unwrap_or_default();
    if !target.contains("apple-darwin") {
        return;
    }
    cc::Build::new()
        .file("src/ocr_vision.m")
        .flag("-fobjc-arc")
        .compile("endzone_ocr_vision");
    println!("cargo:rustc-link-lib=framework=Foundation");
    println!("cargo:rustc-link-lib=framework=CoreGraphics");
    println!("cargo:rustc-link-lib=framework=CoreText");
    println!("cargo:rustc-link-lib=framework=Vision");
}
