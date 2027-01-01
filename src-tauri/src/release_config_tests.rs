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
const LICENSE: &str = include_str!("../../LICENSE");
const MEMBER_TOMLS: [(&str, &str); 2] = [
    ("src-tauri/Cargo.toml", include_str!("../Cargo.toml")),
    (
        "crates/endzone-core/Cargo.toml",
        include_str!("../../crates/endzone-core/Cargo.toml"),
    ),
];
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

/// The placeholder that was committed before the owner generated the updater key. It is never
/// accepted now (Dec 7 audit, E1): putting it back would ship apps that can't verify updates.
pub(crate) const PUBKEY_PLACEHOLDER: &str =
    "REPLACE-WITH-ENDZONE-UPDATER-PUBKEY (run npm run setup:updater-signing)";

/// THE updater public key (minisign, key id 80FBB3F93893CC4E) committed in
/// `src-tauri/tauri.conf.json`. Every installed copy verifies updates against it, so changing it
/// (for example by re-running `setup:updater-signing -f`) breaks updates for every existing
/// install. Only change this together with a deliberate key rotation (docs/RELEASING.md).
const COMMITTED_PUBKEY: &str =
    "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDgwRkJCM0Y5Mzg5M0NDNEUKUldST3pKTTQrYlA3Z01VM0REdGp4bGJ2VS91a1Ixd3FNcUx4NDhaNUU5WHlBYlg2bnpMY2xLa1UK";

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
    assert_eq!(
        key, COMMITTED_PUBKEY,
        "plugins.updater.pubkey changed: installed apps could no longer verify updates"
    );
    assert_ne!(key, PUBKEY_PLACEHOLDER);
    assert_eq!(c["bundle"]["createUpdaterArtifacts"], true);
    // TM2 PR #8: ad-hoc macOS signing, so Apple Silicon doesn't call the app damaged.
    assert_eq!(c["bundle"]["macOS"]["signingIdentity"], "-");
    let before = c["build"]["beforeBuildCommand"].as_str().unwrap();
    assert!(before.starts_with("npm run sync:version && "), "{before}");
}

#[test]
fn pubkey_shape_check() {
    assert!(looks_like_a_real_pubkey(COMMITTED_PUBKEY));
    assert!(!looks_like_a_real_pubkey(PUBKEY_PLACEHOLDER));
    assert!(!looks_like_a_real_pubkey("dW50cnVzdGVk"));
    assert!(looks_like_a_real_pubkey(&"QUJD".repeat(40)));
    assert!(!looks_like_a_real_pubkey(&format!(
        "{} x",
        "QUJD".repeat(40)
    )));
}

/// The SPDX id the manifests declare for the root GPLv3 `LICENSE` (Dec 7 audit, E5).
const SPDX: &str = "GPL-3.0-only";

#[test]
fn every_manifest_declares_the_repo_license() {
    assert!(
        LICENSE
            .trim_start()
            .starts_with("GNU GENERAL PUBLIC LICENSE"),
        "LICENSE is the GPL text"
    );
    assert!(LICENSE.contains("Version 3, 29 June 2007"));
    assert_eq!(json(PACKAGE_JSON)["license"], SPDX, "package.json");
    assert_eq!(
        json(CONF)["bundle"]["license"],
        SPDX,
        "tauri.conf.json bundle.license"
    );
    let workspace = WORKSPACE_TOML
        .split_once("[workspace.package]")
        .expect("[workspace.package]")
        .1;
    let workspace = workspace.split("\n[").next().unwrap();
    assert!(
        workspace
            .lines()
            .any(|l| l.trim() == format!("license = \"{SPDX}\"")),
        "Cargo.toml [workspace.package] license"
    );
    for (name, toml) in MEMBER_TOMLS {
        assert!(
            toml.lines().any(|l| l.trim() == "license.workspace = true"),
            "{name} inherits the workspace license"
        );
    }
    assert_eq!(
        json(PACKAGE_LOCK)["packages"][""]["license"],
        SPDX,
        "package-lock.json"
    );
}

#[test]
fn the_docs_no_longer_call_the_updater_key_a_placeholder() {
    // Dec 7 audit, E1: the real key is committed; stale docs make an accidental revert likelier.
    for (name, text) in [
        ("docs/RELEASING.md", include_str!("../../docs/RELEASING.md")),
        ("docs/SECURITY.md", include_str!("../../docs/SECURITY.md")),
        (
            "docs/ARCHITECTURE.md",
            include_str!("../../docs/ARCHITECTURE.md"),
        ),
    ] {
        assert!(
            !text.contains("REPLACE-WITH-ENDZONE-UPDATER-PUBKEY"),
            "{name} still shows the placeholder key"
        );
        assert!(
            !text.contains("placeholder until the owner generates the key")
                && !text.contains("Until the owner generates the key"),
            "{name} still says the key is a placeholder"
        );
    }
}

const PUBLISH: &str = include_str!("../../.github/workflows/publish.yml");
const CI: &str = include_str!("../../.github/workflows/ci.yml");
const SIGNING_HELPER: &str = include_str!("../../scripts/setup-updater-signing.ps1");

/// The lines of the top-level `on:` block (up to the next top-level key).
fn on_block(workflow: &str) -> Vec<&str> {
    let mut lines = workflow.lines().skip_while(|l| *l != "on:");
    let mut out = vec![lines.next().expect("on: block")];
    out.extend(
        lines
            .take_while(|l| l.is_empty() || l.starts_with(' '))
            .filter(|l| !l.trim().is_empty()),
    );
    out
}

#[test]
fn publish_workflow_matches_tm2() {
    // A Windows checkout may be CRLF; the workflow in git and on the Linux runner is LF.
    let publish = PUBLISH.replace("\r\n", "\n");
    // Only a pushed v* tag or a manual run, exactly as TM2's publish.yml.
    assert_eq!(
        on_block(&publish),
        [
            "on:",
            "  workflow_dispatch:",
            "  push:",
            "    tags:",
            "      - \"v*\""
        ]
    );
    // The PR CI keeps its single pull_request trigger (AGENTS.md).
    let ci_on = on_block(CI);
    assert_eq!(ci_on[1], "  pull_request:", "{ci_on:?}");
    assert!(
        !ci_on.iter().any(|l| [
            "push:",
            "schedule:",
            "workflow_run:",
            "pull_request_target:",
            "workflow_dispatch:"
        ]
        .contains(&l.trim())),
        "{ci_on:?}"
    );

    for needle in [
        "permissions:\n  contents: write",
        "cancel-in-progress: false",
        "fail-fast: false",
        "args: \"--bundles msi -- --locked\"",
        "args: \"--target aarch64-apple-darwin --bundles app,dmg -- --locked\"",
        "args: \"--target x86_64-apple-darwin --bundles app,dmg -- --locked\"",
        "check-updater-manifest:",
        "darwin-aarch64-app",
        "darwin-x86_64-app",
        "npx tauri android build --apk --target aarch64 --ci -- --locked",
        "run: npm run sync:version",
        "echo \"APPLE_SIGNING_IDENTITY=-\" >> \"$GITHUB_ENV\"",
        "TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}",
        "ANDROID_KEYSTORE_BASE64: ${{ secrets.ANDROID_KEYSTORE_BASE64 }}",
        "ANDROID_KEY_ALIAS: ${{ secrets.ANDROID_KEY_ALIAS }}",
        "ANDROID_KEYSTORE_PASSWORD: ${{ secrets.ANDROID_KEYSTORE_PASSWORD }}",
        "pin-release-tag:",
        "needs: pin-release-tag",
        "needs.pin-release-tag.outputs.proceed == 'true'",
        "proceed=false",
        "git push origin \"refs/tags/${tag}\"",
        "releaseDraft: true",
        "prerelease: false",
        "includeUpdaterJson: true",
        "updaterJsonPreferNsis: false",
        "tagName: v__VERSION__",
        "releaseName: \"EndZone v__VERSION__\"",
        "gh release create \"$TAG\" --draft",
        "gh release upload \"$TAG\" android-latest.json --clobber",
        "\"aarch64-linux-android\": {",
        "https://github.com/lspectraa/EndZone/releases/download/v${VERSION}/EndZone-${VERSION}-android-aarch64.apk",
        // EndZone is a Cargo workspace: bundles and the cache live in the root target/.
        "workspaces: \". -> target\"",
        "find target -type f -name '*.dmg' -path '*bundle/dmg*' -print0",
        "find target -type f -name '*.app.tar.gz' -path '*bundle/macos*' -print0",
        "Updater archive has no signature:",
        "Updater archive contains no .app:",
        // EndZone's Gradle needs all 4 keystore keys. CI has no debug-signing opt-in.
        "echo \"storePassword=$ANDROID_KEYSTORE_PASSWORD\"",
        "echo \"keyPassword=$ANDROID_KEYSTORE_PASSWORD\"",
        "verify --print-certs \"$APK\"",
        "grep -q \"CN=Android Debug\"",
        "name: Check the Android files on the draft",
        "EndZone ships with no sources: add your own after installing.",
    ] {
        assert!(publish.contains(needle), "publish.yml should contain {needle}");
    }
    assert_eq!(publish.matches("timeout-minutes: 45").count(), 2);
    // The release body appears twice (desktop releaseBody and the Android NOTES).
    assert_eq!(publish.matches("EndZone builds — Windows MSI").count(), 2);
    // The key has no password: never pass a password variable (TM2's comment explains why).
    // A dmg-only macOS bundle never emits the updater archive, so latest.json
    // has no darwin key and a Mac check fails. The comment may still name that
    // flag; the matrix args must not use it.
    assert!(!publish.contains("--bundles dmg -- --locked"));
    assert!(!publish.contains("TAURI_SIGNING_PRIVATE_KEY_PASSWORD:"));
    assert!(!publish.contains("find src-tauri/target"));
    assert!(!publish.contains("\"./src-tauri -> target\""));
    // No Apple certificate or notarization secrets until the owner enrolls.
    assert!(!publish.contains("secrets.APPLE_"));
    assert!(!publish.contains("APPLE_CERTIFICATE:"));
    assert!(!publish.contains("APPLE_ID:"));

    // The phone build runs after the desktop jobs, and never for a publish-time rebuild.
    // Without a debug-signed fallback, such an APK can't reach a draft.
    assert!(!publish.contains("ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE"));
    let android = publish
        .split_once("\n  publish-android:\n")
        .expect("publish-android job")
        .1;
    let first_key = android
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with('#'))
        .expect("publish-android body");
    assert_eq!(first_key, "needs: [pin-release-tag, publish-tauri]");
    assert!(android.contains("\n    if: needs.pin-release-tag.outputs.proceed == 'true'\n"));
}

#[test]
fn signing_helper_writes_the_pubkey_and_keeps_the_key_outside_the_repo() {
    assert!(SIGNING_HELPER.contains(r#"".tauri\endzone.key""#));
    assert!(SIGNING_HELPER.contains("npm run tauri signer generate -- -w $keyPath --ci -f"));
    // Dec 7 audit, E6: `-p ""` under `--ci` is how a key gets no password; it must not come back
    // on the generate command (a substring match alone would still pass with it appended).
    // Comment lines may explain why; only the commands are checked.
    let generate: Vec<&str> = SIGNING_HELPER
        .lines()
        .map(str::trim)
        .filter(|l| !l.starts_with('#') && l.contains("signer generate"))
        .collect();
    assert!(!generate.is_empty());
    for line in generate {
        let args: Vec<&str> = line.split_whitespace().collect();
        assert!(
            !args
                .iter()
                .any(|a| *a == "-p" || a.starts_with("--password")),
            "no password argument on the generate line: {line}"
        );
        assert!(
            !line.contains("-p \"\"") && !line.contains("-p ''"),
            "{line}"
        );
    }
    assert!(SIGNING_HELPER.contains("src-tauri/tauri.conf.json"));
    assert!(SIGNING_HELPER
        .contains("TAURI_SIGNING_PRIVATE_KEY = full contents of the private key file"));
    assert!(SIGNING_HELPER.contains("lspectraa/EndZone"));
    let scripts = &json(PACKAGE_JSON)["scripts"];
    assert_eq!(
        scripts["setup:updater-signing"],
        "powershell -ExecutionPolicy Bypass -File ./scripts/setup-updater-signing.ps1"
    );
    assert_eq!(scripts["sync:version"], "node ./scripts/sync-version.mjs");
}

#[test]
fn on_block_reader() {
    let wf =
        "name: x\n\non:\n  push:\n    tags:\n      - \"v*\"\n\npermissions:\n  contents: read\n";
    assert_eq!(
        on_block(wf),
        ["on:", "  push:", "    tags:", "      - \"v*\""]
    );
}
