//! Declares the app's own IPC commands so Tauri's ACL covers them: a command is callable only
//! from a window whose capability grants its `allow-<command>` permission
//! (see `capabilities/`: `default.json` grants the shared ones, `desktop.json` the provider
//! window, `get_display_mode`, `window_mode` (app fullscreen), `keep_awake`, `titlebar-windows.json` and
//! `titlebar-macos.json` the custom title bar, and `mobile.json` the
//! phone bridge and the Android APK updater, all to the main window only).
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
    "source_count",
    "read_manifest",
    "add_addon_stream",
    "remove_source",
    "assign_source",
    "try_mirror",
    "detect_source",
    "save_source",
    "edit_source",
    "remove_source_entry",
    "undo_remove_source",
    "list_channels",
    "check_source",
    "refresh_source",
    "find_streams",
    "test_stream",
    "pin_stream",
    "addon_details",
    "find_another_stream",
    "watch_game",
    "list_linear_channels",
    "watch_channel",
    "get_news",
    "team_catalog",
    "get_feeds",
    "check_feed",
    "get_clip_sources",
    "check_clip_source",
    "refresh_news",
    "open_news",
    "game_detail",
    "open_external",
    "open_provider_window",
    "save_state_now",
    "get_display_mode",
    "window_mode",
    "keep_awake",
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
    align_android_library();
}

/// Some Android 15+ phones use 16 KB memory pages. NDK r27 still links for 4 KB unless told
/// otherwise, and such a phone then runs the app in a compatibility mode with a warning.
fn align_android_library() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("android") {
        return;
    }
    println!("cargo:rustc-link-arg-cdylib=-Wl,-z,max-page-size=16384");
    println!("cargo:rustc-link-arg-cdylib=-Wl,-z,common-page-size=16384");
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
