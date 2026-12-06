//! Release and updater configuration tests (docs/RELEASING.md, ADR-013).
//!
//! The release pipeline mirrors Texture Manager 2: `package.json` is the one version source,
//! `npm run sync:version` copies it everywhere else, and keys never enter the repo. These checks
//! fail `cargo test` (and so the PR CI) when the copies drift or a key pattern leaves .gitignore.

const PACKAGE_JSON: &str = include_str!("../../package.json");
const PACKAGE_LOCK: &str = include_str!("../../package-lock.json");
const WORKSPACE_TOML: &str = include_str!("../../Cargo.toml");
const CARGO_LOCK: &str = include_str!("../../Cargo.lock");
const CONF: &str = include_str!("../tauri.conf.json");
const GITIGNORE: &str = include_str!("../../.gitignore");

fn json(text: &str) -> serde_json::Value {
    serde_json::from_str(text).unwrap()
}

/// `version = "…"` of `[workspace.package]` (the first line that starts with `version`, the
/// line `sync-version.mjs` rewrites).
fn workspace_version() -> &'static str {
    let line = WORKSPACE_TOML
        .lines()
        .find(|l| l.starts_with("version"))
        .expect("[workspace.package] version");
    let start = line.find('"').unwrap() + 1;
    &line[start..start + line[start..].find('"').unwrap()]
}

/// The version Cargo.lock records for one package (exactly one entry expected).
fn locked_version(name: &str) -> String {
    let needle = format!("[[package]]\nname = \"{name}\"\nversion = \"");
    let found: Vec<&str> = CARGO_LOCK
        .match_indices(&needle)
        .map(|(i, _)| {
            let rest = &CARGO_LOCK[i + needle.len()..];
            &rest[..rest.find('"').unwrap()]
        })
        .collect();
    assert_eq!(found.len(), 1, "{name} in Cargo.lock: {found:?}");
    found[0].to_string()
}

fn numeric_semver(v: &str) -> bool {
    let parts: Vec<&str> = v.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

#[test]
fn versions_agree() {
    let version = json(PACKAGE_JSON)["version"]
        .as_str()
        .expect("package.json version")
        .to_string();
    // MSI (WiX) rejects pre-release versions, so release versions are numeric only.
    assert!(numeric_semver(&version), "{version}");
    let lock = json(PACKAGE_LOCK);
    let copies = [
        (
            "Cargo.toml [workspace.package]",
            workspace_version().to_string(),
        ),
        (
            "src-tauri/tauri.conf.json",
            json(CONF)["version"].as_str().unwrap().to_string(),
        ),
        ("Cargo.lock endzone", locked_version("endzone")),
        ("Cargo.lock endzone-core", locked_version("endzone-core")),
        (
            "package-lock.json",
            lock["version"].as_str().unwrap().to_string(),
        ),
        (
            "package-lock.json packages[\"\"]",
            lock["packages"][""]["version"]
                .as_str()
                .unwrap()
                .to_string(),
        ),
    ];
    for (what, v) in copies {
        assert_eq!(
            v, version,
            "{what} is {v}, package.json is {version}: run npm run sync:version"
        );
    }
}

#[test]
fn version_parsing_helpers() {
    assert!(numeric_semver("0.1.0"));
    assert!(numeric_semver("10.20.30"));
    assert!(!numeric_semver("0.1"));
    assert!(!numeric_semver("0.1.0-beta"));
    assert!(!numeric_semver("v0.1.0"));
    assert!(!numeric_semver("0..1"));
}

#[test]
fn gitignore_keeps_keys_out() {
    let lines: Vec<&str> = GITIGNORE.lines().map(str::trim).collect();
    for pattern in [
        "*.key",
        "!*.key.pub",
        "*.jks",
        "*.keystore",
        ".env",
        ".env.*",
    ] {
        assert!(lines.contains(&pattern), ".gitignore should list {pattern}");
    }
}

/// The placeholder committed until the owner generates the updater key (docs/RELEASING.md,
/// Signing keys). Not base64 on purpose: the Tauri CLI fails to decode it, so a release build
/// stops loudly instead of shipping apps that can never verify an update.
pub(crate) const PUBKEY_PLACEHOLDER: &str =
    "REPLACE-WITH-ENDZONE-UPDATER-PUBKEY (run npm run setup:updater-signing)";

/// A real minisign public key as `tauri signer generate` writes it: one base64 line.
fn looks_like_a_real_pubkey(key: &str) -> bool {
    key.len() >= 100
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '/' || c == '=')
}

#[test]
fn updater_config_is_pinned() {
    let c = json(CONF);
    let updater = &c["plugins"]["updater"];
    assert_eq!(
        updater["endpoints"],
        serde_json::json!([
            "https://github.com/lspectraa/EndZone/releases/latest/download/latest.json"
        ])
    );
    assert_eq!(
        updater["windows"],
        serde_json::json!({ "installMode": "passive" })
    );
    let key = updater["pubkey"].as_str().expect("plugins.updater.pubkey");
    assert!(
        key == PUBKEY_PLACEHOLDER || looks_like_a_real_pubkey(key),
        "pubkey must be the placeholder or the generated public key: {key}"
    );
    assert_eq!(c["bundle"]["createUpdaterArtifacts"], true);
    // TM2 PR #8: ad-hoc macOS signing, so Apple Silicon doesn't call the app damaged.
    assert_eq!(c["bundle"]["macOS"]["signingIdentity"], "-");
    let before = c["build"]["beforeBuildCommand"].as_str().unwrap();
    assert!(before.starts_with("npm run sync:version && "), "{before}");
}

#[test]
fn pubkey_shape_check() {
    assert!(!looks_like_a_real_pubkey(PUBKEY_PLACEHOLDER));
    assert!(!looks_like_a_real_pubkey("dW50cnVzdGVk"));
    assert!(looks_like_a_real_pubkey(&"QUJD".repeat(40)));
    assert!(!looks_like_a_real_pubkey(&format!(
        "{} x",
        "QUJD".repeat(40)
    )));
}
