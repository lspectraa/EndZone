//! Security configuration tests (backlog item 2, docs/SECURITY.md).
//!
//! Checks the shipped CSP, the capability file and the command list against each other, so a
//! loosened directive, a new plugin permission or a command added in one place but not the
//! others fails `cargo test`.

use serde_json::Value;
use std::collections::BTreeSet;

const CONF: &str = include_str!("../tauri.conf.json");
const CAPABILITY: &str = include_str!("../capabilities/default.json");
const DESKTOP_CAPABILITY: &str = include_str!("../capabilities/desktop.json");
const MOBILE_CAPABILITY: &str = include_str!("../capabilities/mobile.json");
const ANDROID_CONF: &str = include_str!("../tauri.android.conf.json");
const LIB_RS: &str = include_str!("lib.rs");
const BUILD_RS: &str = include_str!("../build.rs");
const CARGO_TOML: &str = include_str!("../Cargo.toml");

fn conf() -> Value {
    serde_json::from_str(CONF).unwrap()
}

/// `directive -> sources` from a CSP string.
fn directives(csp: &str) -> Vec<(String, Vec<String>)> {
    csp.split(';')
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(|d| {
            let mut it = d.split_whitespace();
            let name = it.next().unwrap().to_string();
            (name, it.map(str::to_string).collect())
        })
        .collect()
}

fn get<'a>(d: &'a [(String, Vec<String>)], name: &str) -> &'a [String] {
    d.iter()
        .find(|(n, _)| n == name)
        .map(|(_, v)| v.as_slice())
        .unwrap_or_else(|| panic!("CSP is missing {name}"))
}

fn csp(key: &str) -> String {
    conf()["app"]["security"][key]
        .as_str()
        .unwrap_or_else(|| panic!("{key} missing"))
        .to_string()
}

#[test]
fn production_csp_is_tight() {
    let c = csp("csp");
    let d = directives(&c);
    let names: Vec<&str> = d.iter().map(|(n, _)| n.as_str()).collect();
    let unique: BTreeSet<&str> = names.iter().copied().collect();
    assert_eq!(names.len(), unique.len(), "duplicate directive in {c}");
    assert!(!c.contains("unsafe-eval"), "{c}");
    assert!(!c.contains("unsafe-inline"), "{c}");
    assert!(!c.contains("'wasm-unsafe-eval'"), "{c}");
    assert!(
        d.iter()
            .all(|(_, v)| !v.iter().any(|s| s == "*" || s == "data:*")),
        "no wildcards: {c}"
    );
    assert_eq!(get(&d, "script-src"), ["'self'"]);
    assert_eq!(get(&d, "style-src"), ["'self'"]);
    assert_eq!(get(&d, "object-src"), ["'none'"]);
    assert_eq!(get(&d, "base-uri"), ["'none'"]);
    assert_eq!(get(&d, "form-action"), ["'none'"]);
    assert_eq!(get(&d, "frame-ancestors"), ["'none'"]);
    assert_eq!(get(&d, "font-src"), ["'self'"]);
    // Only the privacy-enhanced video embed may be framed.
    assert_eq!(get(&d, "frame-src"), ["https://www.youtube-nocookie.com"]);
    // Team logos and news pictures come from the shell's local caches
    // (`ezlogo:`, `ezimg:`; `http://*.localhost` on Windows), never from remote hosts.
    assert_eq!(
        get(&d, "img-src"),
        [
            "'self'",
            "data:",
            "blob:",
            "ezlogo:",
            "http://ezlogo.localhost",
            "ezimg:",
            "http://ezimg.localhost"
        ]
    );
    // default-src never allows the network at large.
    assert!(get(&d, "default-src")
        .iter()
        .all(|s| s != "http:" && s != "https:"));
    // Workers only from the app or blob: (hls.js).
    assert_eq!(get(&d, "worker-src"), ["'self'", "blob:"]);
    // User streams are arbitrary hosts, so media and fetch (hls.js) need http(s): that's the
    // one broad allowance, and it's documented in docs/SECURITY.md.
    for s in ["http:", "https:"] {
        assert!(get(&d, "media-src").iter().any(|x| x == s));
        assert!(get(&d, "connect-src").iter().any(|x| x == s));
    }
}

#[test]
fn dev_csp_only_relaxes_what_vite_dev_needs() {
    let prod = directives(&csp("csp"));
    let dev = directives(&csp("devCsp"));
    assert_eq!(prod.len(), dev.len());
    for ((pn, pv), (dn, dv)) in prod.iter().zip(&dev) {
        assert_eq!(pn, dn);
        let extra: Vec<&String> = dv.iter().filter(|s| !pv.contains(s)).collect();
        match pn.as_str() {
            "style-src" => assert_eq!(extra, ["'unsafe-inline'"]),
            "connect-src" => assert_eq!(extra, ["ws://localhost:1420"]),
            _ => assert!(extra.is_empty(), "{pn} differs in devCsp: {extra:?}"),
        }
        assert!(pv.iter().all(|s| dv.contains(s)), "{pn}");
    }
    assert!(!csp("devCsp").contains("unsafe-eval"));
}

/// Security switches that must stay off in a (merged) Tauri config.
fn dangerous_switches(c: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let sec = &c["app"]["security"];
    for key in [
        "dangerousDisableAssetCspModification",
        "assetProtocol",
        "dangerousRemoteDomainIpcAccess",
        "capabilities",
    ] {
        if sec.get(key).is_some() {
            out.push(format!("app.security.{key} must stay unset"));
        }
    }
    if c["app"]["withGlobalTauri"] == Value::Bool(true) {
        out.push("app.withGlobalTauri must stay off".into());
    }
    out.extend(plugin_config_problems(c));
    out
}

/// Plugin config: only the desktop updater's (Texture Manager 2's shape: pubkey, endpoints and the
/// Windows install mode). No other plugin, and none of its `dangerous*` switches (plain-http
/// endpoints, invalid certificates or hostnames), downgrades or unknown keys.
fn plugin_config_problems(c: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let Some(plugins) = c.get("plugins") else {
        return out;
    };
    let Some(plugins) = plugins.as_object() else {
        return vec!["plugins must be an object".into()];
    };
    for (name, cfg) in plugins {
        if name != "updater" {
            out.push(format!(
                "no plugin config except the updater's (found {name})"
            ));
            continue;
        }
        let keys: Vec<&String> = cfg
            .as_object()
            .map(|o| o.keys().collect())
            .unwrap_or_default();
        for k in keys {
            if !["pubkey", "endpoints", "windows"].contains(&k.as_str()) {
                out.push(format!("plugins.updater.{k} must stay unset"));
            }
        }
    }
    out
}

/// RFC 7396 JSON merge patch: how Tauri layers `tauri.<platform>.conf.json` over the base.
fn merge(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            for (k, v) in p {
                if v.is_null() {
                    b.remove(k);
                } else {
                    merge(b.entry(k.clone()).or_insert(Value::Null), v);
                }
            }
        }
        (b, p) => *b = p.clone(),
    }
}

fn android_merged() -> Value {
    let mut c = conf();
    merge(&mut c, &serde_json::from_str(ANDROID_CONF).unwrap());
    c
}

/// The Android file may only override the dev CSP (and empty the desktop bundle targets).
/// Anything else (windows, devUrl, identifier, plugins, withGlobalTauri…) is merged into the
/// Android build without showing up in the desktop config, so it must be reviewed here first.
fn android_override_problems(android: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let keys = |v: &Value| -> Vec<String> {
        v.as_object()
            .map(|o| o.keys().cloned().collect())
            .unwrap_or_default()
    };
    let allow = |path: &str, v: &Value, ok: &[&str], out: &mut Vec<String>| {
        for k in keys(v) {
            if !ok.contains(&k.as_str()) {
                out.push(format!(
                    "{path}{k} isn't allowed in tauri.android.conf.json"
                ));
            }
        }
    };
    allow("", android, &["$schema", "bundle", "app"], &mut out);
    allow(
        "bundle.",
        &android["bundle"],
        &["targets", "createUpdaterArtifacts"],
        &mut out,
    );
    // The phone has no desktop updater: an Android build must never try to sign updater bundles.
    if android["bundle"]
        .get("createUpdaterArtifacts")
        .is_some_and(|v| v != &Value::Bool(false))
    {
        out.push("bundle.createUpdaterArtifacts must be false for Android".into());
    }
    allow("app.", &android["app"], &["security"], &mut out);
    allow(
        "app.security.",
        &android["app"]["security"],
        &["devCsp"],
        &mut out,
    );
    let mut merged = conf();
    merge(&mut merged, android);
    out.extend(dangerous_switches(&merged));
    out
}

#[test]
fn no_dangerous_security_switches() {
    let c = conf();
    assert_eq!(dangerous_switches(&c), Vec::<String>::new());
    // The Android build gets the merged config: same rules.
    assert_eq!(dangerous_switches(&android_merged()), Vec::<String>::new());
    // No extra tauri features (e.g. the asset protocol or devtools in release).
    let tauri_line = CARGO_TOML
        .lines()
        .find(|l| l.starts_with("tauri ="))
        .unwrap();
    assert!(tauri_line.contains("features = []"), "{tauri_line}");
    assert!(!CARGO_TOML.contains("tauri-plugin-shell"));
    assert!(!CARGO_TOML.contains("tauri-plugin-fs"));
    assert!(!CARGO_TOML.contains("tauri-plugin-http"));
}

#[test]
fn the_updater_plugins_are_desktop_only() {
    // Cargo: the updater and process plugins sit only in the non-mobile target table, so they are
    // never compiled into the Android app (as in Texture Manager 2).
    let table =
        "[target.'cfg(not(any(target_os = \"android\", target_os = \"ios\")))'.dependencies]";
    let start = CARGO_TOML
        .find(table)
        .expect("desktop-only dependency table");
    let body = &CARGO_TOML[start + table.len()..];
    let body = &body[..body.find("\n[").unwrap_or(body.len())];
    for name in ["tauri-plugin-updater", "tauri-plugin-process"] {
        assert_eq!(CARGO_TOML.matches(name).count(), 1, "{name} declared once");
        assert!(
            body.lines().any(|l| l.starts_with(&format!("{name} ="))),
            "{name} belongs in the desktop-only table"
        );
    }
    // lib.rs registers both right under #[cfg(desktop)], nowhere else.
    let at = LIB_RS
        .find("tauri_plugin_updater::Builder::new()")
        .expect("updater registered");
    let cfg = LIB_RS[..at]
        .rfind("#[cfg(desktop)]")
        .expect("#[cfg(desktop)]");
    let between = &LIB_RS[cfg..at];
    assert!(
        between.contains("tauri_plugin_process::init()"),
        "{between}"
    );
    assert!(!between.contains(';'), "one statement: {between}");
    assert_eq!(LIB_RS.matches("tauri_plugin_updater::").count(), 1);
    assert_eq!(LIB_RS.matches("tauri_plugin_process::").count(), 1);
}

#[test]
fn plugin_config_check_catches_what_it_should() {
    assert!(plugin_config_problems(&conf()).is_empty());
    for (what, plugins) in [
        (
            "another plugin",
            serde_json::json!({ "shell": { "open": true } }),
        ),
        (
            "plain-http endpoints",
            serde_json::json!({ "updater": { "pubkey": "x", "dangerousInsecureTransportProtocol": true } }),
        ),
        (
            "invalid certificates",
            serde_json::json!({ "updater": { "pubkey": "x", "dangerousAcceptInvalidCerts": true } }),
        ),
        (
            "downgrades",
            serde_json::json!({ "updater": { "pubkey": "x", "allowDowngrades": true } }),
        ),
        ("not an object", serde_json::json!([])),
    ] {
        let mut c = conf();
        c["plugins"] = plugins;
        assert!(
            !plugin_config_problems(&c).is_empty(),
            "{what} must fail the plugin config check"
        );
    }
}

/// Names inside `generate_handler![...]` in lib.rs.
fn handler_commands() -> BTreeSet<String> {
    let start = LIB_RS.find("generate_handler![").unwrap() + "generate_handler![".len();
    let end = start + LIB_RS[start..].find(']').unwrap();
    LIB_RS[start..end]
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Names in `COMMANDS` in build.rs.
fn build_commands() -> BTreeSet<String> {
    let start = BUILD_RS.find("const COMMANDS").unwrap();
    let body = &BUILD_RS[start..];
    let body = &body[body.find("= &[").unwrap() + 4..body.find("];").unwrap()];
    body.split(',')
        .map(|s| s.trim().trim_matches('"').to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Plain permission ids of one capability file.
fn grants(cap: &Value) -> BTreeSet<String> {
    cap["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().expect("plain permission ids only").to_string())
        .collect()
}

fn caps() -> [(&'static str, Value); 3] {
    [
        ("default", serde_json::from_str(CAPABILITY).unwrap()),
        ("desktop", serde_json::from_str(DESKTOP_CAPABILITY).unwrap()),
        ("mobile", serde_json::from_str(MOBILE_CAPABILITY).unwrap()),
    ]
}

#[test]
fn every_command_is_declared_and_granted_to_the_main_window_only() {
    for (name, cap) in caps() {
        assert_eq!(cap["windows"], serde_json::json!(["main"]), "{name}");
        assert!(
            cap.get("remote").is_none(),
            "no remote origins get IPC ({name})"
        );
        assert!(cap.get("webviews").is_none(), "{name}");
    }

    let handlers = handler_commands();
    assert_eq!(
        handlers,
        build_commands(),
        "build.rs COMMANDS vs generate_handler!"
    );
    let [(_, default), (_, desktop), (_, mobile)] = caps();
    let mut granted = grants(&default);
    granted.extend(grants(&desktop));
    granted.extend(grants(&mobile));
    let mut expected: BTreeSet<String> = handlers
        .iter()
        .map(|c| format!("allow-{}", c.replace('_', "-")))
        .collect();
    expected.insert("core:event:allow-listen".into());
    expected.insert("core:event:allow-unlisten".into());
    // The desktop updater and relaunch (desktop.json only).
    expected.insert("updater:default".into());
    expected.insert("process:default".into());
    // Custom title bar (ez-016). Windows caption buttons, plus drag on Windows and macOS.
    let windows_bar: Value =
        serde_json::from_str(include_str!("../capabilities/titlebar-windows.json")).unwrap();
    let macos_bar: Value =
        serde_json::from_str(include_str!("../capabilities/titlebar-macos.json")).unwrap();
    granted.extend(grants(&windows_bar));
    granted.extend(grants(&macos_bar));
    for p in [
        "core:window:allow-minimize",
        "core:window:allow-toggle-maximize",
        "core:window:allow-close",
        "core:window:allow-start-dragging",
        "core:window:allow-internal-toggle-maximize",
        "core:window:allow-is-maximized",
        "core:window:allow-is-focused",
    ] {
        expected.insert(p.into());
    }
    assert_eq!(granted, expected);
}

#[test]
fn platform_only_commands_stay_on_their_platform() {
    let [(_, default), (_, desktop), (_, mobile)] = caps();
    // The shared file applies everywhere, so it must not name a platform or a platform command.
    assert!(default.get("platforms").is_none());
    let shared = grants(&default);
    assert!(!shared.contains("allow-open-provider-window"));
    assert!(!shared.contains("allow-mobile-media"));
    // Steam Deck Game Mode detection and multiview fullscreen stay on the desktop.
    assert!(!shared.contains("allow-window-mode"));
    assert!(!shared.contains("allow-get-display-mode"));
    assert!(!grants(&mobile).contains("allow-window-mode"));
    // The phone holds its own screen through `mobile_media` (ez-055).
    assert!(!shared.contains("allow-keep-awake"));
    assert!(!grants(&mobile).contains("allow-keep-awake"));
    assert_eq!(
        desktop["platforms"],
        serde_json::json!(["linux", "macOS", "windows"])
    );
    assert_eq!(
        grants(&desktop),
        BTreeSet::from([
            "allow-open-provider-window".to_string(),
            "allow-save-state-now".to_string(),
            "allow-get-display-mode".to_string(),
            "allow-window-mode".to_string(),
            "allow-keep-awake".to_string(),
            "updater:default".to_string(),
            "process:default".to_string(),
        ])
    );
    // The updater and process plugins are desktop-only: no grant anywhere else.
    for g in shared.iter().chain(grants(&mobile).iter()) {
        assert!(
            !g.starts_with("updater:") && !g.starts_with("process:"),
            "{g} must stay desktop-only"
        );
    }
    assert_eq!(mobile["platforms"], serde_json::json!(["android"]));
    // The phone bridge plus TM2's Android APK updater (android_update.rs).
    let android_update = [
        "allow-android-check-app-update",
        "allow-android-download-app-update",
        "allow-android-install-app-update",
        "allow-android-can-install-packages",
        "allow-android-open-install-permission-settings",
    ];
    let mut want = BTreeSet::from(["allow-mobile-media".to_string()]);
    want.extend(android_update.iter().map(|s| s.to_string()));
    assert_eq!(grants(&mobile), want);
    for g in android_update {
        assert!(!shared.contains(g), "{g} is Android-only");
        assert!(!grants(&desktop).contains(g), "{g} is Android-only");
    }
    // The custom title bar is not the general window API, and Linux was not given it.
    let windows_bar: Value =
        serde_json::from_str(include_str!("../capabilities/titlebar-windows.json")).unwrap();
    let macos_bar: Value =
        serde_json::from_str(include_str!("../capabilities/titlebar-macos.json")).unwrap();
    assert_eq!(windows_bar["platforms"], serde_json::json!(["windows"]));
    assert_eq!(macos_bar["platforms"], serde_json::json!(["macOS"]));
    assert_eq!(windows_bar["windows"], serde_json::json!(["main"]));
    assert_eq!(macos_bar["windows"], serde_json::json!(["main"]));
    let win_perms = grants(&windows_bar);
    let mac_perms = grants(&macos_bar);
    assert!(mac_perms.is_subset(&win_perms));
    assert!(!mac_perms.contains("core:window:allow-close"));
    assert!(!mac_perms.contains("core:window:allow-minimize"));
    for g in shared
        .iter()
        .chain(grants(&desktop).iter())
        .chain(grants(&mobile).iter())
    {
        assert!(!g.starts_with("core:window:"), "{g} is title-bar only");
    }
}

#[test]
fn only_the_capability_files_we_ship_exist() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut files: Vec<_> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    files.sort();
    assert_eq!(
        files,
        [
            "default.json",
            "desktop.json",
            "mobile.json",
            "titlebar-macos.json",
            "titlebar-windows.json"
        ]
    );
}

#[test]
fn android_conf_only_overrides_the_dev_csp() {
    let android: Value = serde_json::from_str(ANDROID_CONF).unwrap();
    assert_eq!(android_override_problems(&android), Vec::<String>::new());
    // The merged Android config keeps the base window, identifier and dev URL.
    let merged = android_merged();
    let base = conf();
    for key in ["identifier", "productName", "build"] {
        assert_eq!(merged[key], base[key], "{key}");
    }
    assert_eq!(merged["app"]["windows"], base["app"]["windows"]);
    assert_eq!(
        merged["app"]["security"]["csp"],
        base["app"]["security"]["csp"]
    );
}

#[test]
fn android_override_check_catches_what_it_should() {
    let android: Value = serde_json::from_str(ANDROID_CONF).unwrap();
    for (what, patch) in [
        (
            "withGlobalTauri",
            serde_json::json!({ "app": { "withGlobalTauri": true } }),
        ),
        (
            "a window URL",
            serde_json::json!({ "app": { "windows": [{ "url": "https://example.com" }] } }),
        ),
        (
            "devUrl",
            serde_json::json!({ "build": { "devUrl": "http://0.0.0.0:1420" } }),
        ),
        (
            "identifier",
            serde_json::json!({ "identifier": "com.example.other" }),
        ),
        (
            "plugins",
            serde_json::json!({ "plugins": { "shell": { "open": true } } }),
        ),
        (
            "updater plugin config",
            serde_json::json!({ "plugins": { "updater": { "pubkey": "x" } } }),
        ),
        (
            "updater artifacts",
            serde_json::json!({ "bundle": { "createUpdaterArtifacts": true } }),
        ),
        (
            "assetProtocol",
            serde_json::json!({ "app": { "security": { "assetProtocol": { "enable": true } } } }),
        ),
        (
            "remote IPC",
            serde_json::json!({ "app": { "security": { "dangerousRemoteDomainIpcAccess": [] } } }),
        ),
        (
            "a release CSP",
            serde_json::json!({ "app": { "security": { "csp": "default-src *" } } }),
        ),
    ] {
        let mut bad = android.clone();
        merge(&mut bad, &patch);
        assert!(
            !android_override_problems(&bad).is_empty(),
            "{what} must fail the Android override check"
        );
    }
}

#[test]
fn json_merge_follows_rfc_7396() {
    let mut a = serde_json::json!({ "a": 1, "b": { "c": 2, "d": 3 } });
    merge(
        &mut a,
        &serde_json::json!({ "b": { "c": null, "e": 4 }, "f": [1] }),
    );
    assert_eq!(
        a,
        serde_json::json!({ "a": 1, "b": { "d": 3, "e": 4 }, "f": [1] })
    );
}

/// Platform files replace the `windows` array (RFC 7396), so each one repeats the base window
/// and may only add chrome. Linux has no file: its frame was not decided.
fn chrome_overlay(name: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap()
}

fn assert_only_window_chrome(patch: &Value, extra: &[&str]) {
    let top = patch.as_object().expect("object");
    let top_keys: Vec<&str> = top.keys().map(String::as_str).collect();
    assert_eq!(top_keys, ["app"]);
    let app = top["app"].as_object().unwrap();
    let app_keys: Vec<&str> = app.keys().map(String::as_str).collect();
    assert_eq!(app_keys, ["windows"]);
    let mut merged = conf();
    let base_window = merged["app"]["windows"][0].clone();
    merge(&mut merged, patch);
    assert_eq!(merged["plugins"], conf()["plugins"], "updater stays put");
    assert_eq!(merged["bundle"], conf()["bundle"]);
    let window = &merged["app"]["windows"][0];
    let got = window.as_object().unwrap();
    let base = base_window.as_object().unwrap();
    for (k, v) in base {
        assert_eq!(&got[k], v, "{k}");
    }
    for k in got.keys() {
        if !base.contains_key(k) {
            assert!(extra.contains(&k.as_str()), "unexpected window key {k}");
        }
    }
}

#[test]
fn titlebar_platform_config_only_changes_window_chrome() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    assert!(
        !dir.join("tauri.linux.conf.json").exists(),
        "Linux window chrome was not decided"
    );
    let windows = chrome_overlay("tauri.windows.conf.json");
    let macos = chrome_overlay("tauri.macos.conf.json");
    assert_only_window_chrome(&windows, &["decorations"]);
    assert_only_window_chrome(
        &macos,
        &["titleBarStyle", "hiddenTitle", "trafficLightPosition"],
    );
    let mut win = conf();
    merge(&mut win, &windows);
    assert_eq!(
        win["app"]["windows"][0]["decorations"].as_bool(),
        Some(false)
    );
    let mut mac = conf();
    merge(&mut mac, &macos);
    let w = &mac["app"]["windows"][0];
    assert!(
        w.get("decorations").is_none(),
        "macOS keeps its decorations"
    );
    assert_eq!(w["titleBarStyle"].as_str(), Some("Overlay"));
    assert_eq!(w["hiddenTitle"].as_bool(), Some(true));
    // tao sets the title-bar container to buttonHeight + y and leaves the button's own
    // origin.y. On macOS 26 the visual centre is about y - 2, so 28.5 centres a light
    // in the 53px bar. x is the close button's left edge.
    assert_eq!(w["trafficLightPosition"]["x"].as_f64(), Some(16.0));
    assert_eq!(w["trafficLightPosition"]["y"].as_f64(), Some(28.5));
    // Android still inherits the decorated base window.
    assert_eq!(android_merged()["app"]["windows"], conf()["app"]["windows"]);
}

#[test]
fn android_overrides_keep_the_production_csp() {
    let android: Value = serde_json::from_str(ANDROID_CONF).unwrap();
    let sec = &android["app"]["security"];
    // Release builds use the shared CSP; only the dev server host for adb reverse is added.
    assert!(
        sec.get("csp").is_none(),
        "Android must not override the release CSP"
    );
    assert!(sec.get("capabilities").is_none());
    assert!(sec.get("dangerousDisableAssetCspModification").is_none());
    let dev = sec["devCsp"].as_str().expect("Android devCsp");
    let prod = directives(&csp("csp"));
    let dev = directives(dev);
    assert_eq!(prod.len(), dev.len());
    for ((pn, pv), (dn, dv)) in prod.iter().zip(&dev) {
        assert_eq!(pn, dn);
        let extra: Vec<&String> = dv.iter().filter(|s| !pv.contains(s)).collect();
        match pn.as_str() {
            "style-src" => assert_eq!(extra, ["'unsafe-inline'"]),
            "connect-src" => {
                // Vite and its HMR socket: over adb reverse (localhost / 127.0.0.1), and on the
                // PC's LAN address for `android:dev --wifi` (`tauri android dev --host`), where
                // the HMR socket is ws://<LAN-IP>:1421. Dev builds only.
                assert!(
                    !extra.is_empty()
                        && extra.iter().all(|s| s.starts_with("ws://localhost:")
                            || s.starts_with("ws://127.0.0.1:")
                            || s.as_str() == "ws://*:1421"),
                    "{extra:?}"
                );
                assert!(
                    extra.iter().any(|s| s.as_str() == "ws://*:1421"),
                    "Wi-Fi HMR"
                );
            }
            _ => assert!(
                extra.is_empty(),
                "{pn} differs in the Android devCsp: {extra:?}"
            ),
        }
        assert!(pv.iter().all(|s| dv.contains(s)), "{pn}");
    }
}

#[test]
fn the_apk_download_takes_nothing_from_the_webview() {
    // Dec6-E2: the shell downloads the APK its own check found; no URL or digest argument.
    assert!(LIB_RS.contains(
        "async fn android_download_app_update(app: AppHandle) -> Result<serde_json::Value, String>"
    ));
    let bridge = include_str!("../../src/bridge/mobileNative.ts");
    assert!(bridge.contains("download: () => invoke<unknown>('android_download_app_update'),"));
}

#[test]
fn ui_uses_only_granted_commands() {
    // The desktop bridge and the phone bridge are the only files that invoke commands.
    let bridge = [
        include_str!("../../src/bridge/tauri.ts"),
        include_str!("../../src/bridge/mobileNative.ts"),
    ]
    .join("\n");
    let handlers = handler_commands();
    let mut used = BTreeSet::new();
    // Every `call('name', …)` / `call<T>('name')` / `invoke<T>('name', …)` in the bridges.
    for word in ["call", "invoke"] {
        for (i, _) in bridge.match_indices(word) {
            let rest = &bridge[i + word.len()..];
            let rest = match rest.strip_prefix('<') {
                Some(r) => &r[r.find('>').unwrap() + 1..],
                None => rest,
            };
            if let Some(r) = rest.strip_prefix("('") {
                let name = &r[..r.find('\'').unwrap()];
                used.insert(name.to_string());
            }
        }
    }
    assert!(used.len() >= 10, "{used:?}");
    assert!(used.is_subset(&handlers), "{used:?} vs {handlers:?}");
    // Nothing exposed that the UI never calls.
    assert_eq!(used, handlers, "unused commands widen the IPC surface");
}

#[test]
fn security_and_architecture_docs_match_the_commands() {
    // docs/SECURITY.md is the IPC inventory: it must name every command, the count, every
    // capability file and the phone's engine slot commands (Dec 4 audit E14).
    let security = include_str!("../../docs/SECURITY.md");
    let architecture = include_str!("../../docs/ARCHITECTURE.md");
    let commands = build_commands();
    for c in &commands {
        let quoted = format!("`{c}`");
        assert!(
            security.contains(&quoted),
            "docs/SECURITY.md should list {quoted}"
        );
        assert!(
            architecture.contains(&quoted),
            "docs/ARCHITECTURE.md should list {quoted}"
        );
    }
    let count = format!("**{} commands**", commands.len());
    assert!(
        security.contains(&count),
        "docs/SECURITY.md should say {count}"
    );
    for file in [
        "default.json",
        "desktop.json",
        "mobile.json",
        "titlebar-macos.json",
        "titlebar-windows.json",
    ] {
        assert!(security.contains(&format!("`{file}`")), "{file}");
        assert!(architecture.contains(&format!("`{file}`")), "{file}");
    }
    let engine = include_str!("../../crates/endzone-core/src/engine.rs");
    for (variant, wire) in [
        ("SetSlots", "set_slots"),
        ("KeepSlot", "keep_slot"),
        ("PinSlot", "pin_slot"),
        ("SwapSlot", "swap_slot"),
        ("TradeSlots", "trade_slots"),
        ("AddSlot", "add_slot"),
        ("RemoveSlot", "remove_slot"),
    ] {
        assert!(engine.contains(&format!("    {variant} {{")), "{variant}");
        assert!(security.contains(&format!("`{wire}`")), "{wire}");
    }
    assert!(security.contains("`mobile_media` | Android only"));
}

#[test]
fn smoke_hook_and_logs_print_no_secrets() {
    // The only println! in the shell is the smoke line, which prints counts and the mode.
    let prints: Vec<&str> = LIB_RS
        .lines()
        .chain(include_str!("runtime.rs").lines())
        .chain(include_str!("net.rs").lines())
        .chain(include_str!("settings.rs").lines())
        .chain(include_str!("logos.rs").lines())
        .chain(include_str!("mobile.rs").lines())
        .chain(include_str!("android_update.rs").lines())
        .filter(|l| {
            let t = l.trim_start();
            !t.starts_with("//")
                && (t.contains("println!") || t.contains("eprintln!") || t.contains("dbg!"))
        })
        .collect();
    assert_eq!(prints.len(), 1, "{prints:?}");
    assert!(prints[0].contains("println!("));
}

#[test]
fn the_provider_window_doc_stays_in_one_piece() {
    // Dec 8 audit E6: another command was pasted into the middle of this doc comment.
    let doc: Vec<&str> = LIB_RS
        .lines()
        .skip_while(|l| !l.starts_with("/// Provider window:"))
        .take_while(|l| l.starts_with("///"))
        .collect();
    let text = doc.join("\n");
    assert!(text.contains("no IPC access"), "{text}");
    assert!(text.contains("never frame-captured"), "{text}");
    let after = LIB_RS
        .lines()
        .skip_while(|l| !l.starts_with("/// Provider window:"))
        .nth(doc.len() + 1);
    assert_eq!(
        after.map(str::trim),
        Some("async fn open_provider_window(app: AppHandle, tile: u8, url: String) -> Result<(), String> {")
    );
}

#[test]
fn the_picture_download_doc_states_the_proxy_rule() {
    // 2026-12-12 audit E1: the doc said "public addresses only" with no word on proxies.
    let security = include_str!("../../docs/SECURITY.md");
    let bullet: String = security
        .lines()
        .skip_while(|l| !l.contains("Through a proxy the host check is best effort"))
        .skip(1)
        .take_while(|l| l.starts_with("  "))
        .collect::<Vec<_>>()
        .join(" ");
    assert!(bullet.contains("`PublicDns::check_proxied`"), "{bullet}");
    assert!(bullet.contains("still authoritative"), "{bullet}");
    // Desktop builds also follow the OS proxy settings on macOS and Windows.
    assert!(bullet.contains("`system-proxy`"), "{bullet}");
    assert!(bullet.contains("OS proxy settings"), "{bullet}");
    for test in [
        "a_proxied_picture_host_is_still_checked_for_public_addresses",
        "a_proxied_redirect_hop_is_checked_for_public_addresses",
        "the_app_client_checks_hosts_first_even_with_no_proxy_in_the_environment",
    ] {
        assert!(bullet.contains(test), "{test}: {bullet}");
        assert!(
            include_str!("imgcache.rs").contains(&format!("fn {test}()")),
            "{test}"
        );
    }
}
