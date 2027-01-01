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
        "\npermissions:\n  contents: read\n",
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

    // The phone jobs run after the desktop jobs, and never for a publish-time rebuild.
    // Without a debug-signed fallback, such an APK can't reach a draft.
    assert!(!publish.contains("ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE"));
    for (name, needs) in [
        ("build-android", "needs: [pin-release-tag, publish-tauri]"),
        (
            "publish-android",
            "needs: [pin-release-tag, publish-tauri, build-android]",
        ),
    ] {
        let job = job(&publish, name);
        assert_eq!(job.lines().next().unwrap().trim(), needs, "{name}");
        assert!(
            job.contains("\n    if: needs.pin-release-tag.outputs.proceed == 'true'\n"),
            "{name}"
        );
    }
}

// --- Signing keys in publish.yml (Dec 31 audit, E1; ADR-013) -------------------------------------

/// publish.yml as the Linux runner sees it, without comment lines.
fn publish_code() -> String {
    let code: Vec<&str> = PUBLISH
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .collect();
    code.join("\n") + "\n"
}

/// The names under `jobs:`, in order.
fn job_names(workflow: &str) -> Vec<&str> {
    let jobs = workflow.split_once("\njobs:\n").expect("jobs:").1;
    jobs.lines()
        .filter(|l| l.starts_with("  ") && !l[2..].starts_with([' ', '#']))
        .filter_map(|l| l.trim().strip_suffix(':'))
        .collect()
}

/// The body of one job, up to the next line indented like a job name.
fn job<'a>(workflow: &'a str, name: &str) -> &'a str {
    let body = workflow
        .split_once(&format!("\n  {name}:\n"))
        .unwrap_or_else(|| panic!("job {name}"))
        .1;
    let end = body
        .match_indices("\n  ")
        .find(|(i, _)| !body[i + 3..].starts_with(' '))
        .map_or(body.len(), |(i, _)| i + 1);
    &body[..end]
}

/// The steps of a job, each from its first key.
fn steps(job: &str) -> Vec<&str> {
    let steps = job.split_once("    steps:\n").expect("steps:").1;
    steps.split("      - ").skip(1).collect()
}

fn step<'a>(job: &'a str, name: &str) -> &'a str {
    steps(job)
        .into_iter()
        .find(|s| s.starts_with(&format!("name: {name}\n")))
        .unwrap_or_else(|| panic!("step {name}"))
}

/// The entries of a `permissions:` block at one indentation.
fn permissions<'a>(text: &'a str, indent: &str) -> Vec<&'a str> {
    let start = format!("{indent}permissions:");
    let inner = format!("{indent}  ");
    text.lines()
        .skip_while(|l| *l != start)
        .skip(1)
        .take_while(|l| l.starts_with(&inner))
        .map(|l| l.split('#').next().unwrap().trim())
        .collect()
}

#[test]
fn every_action_in_publish_is_pinned_to_a_commit() {
    let code = publish_code();
    let mut pins = std::collections::BTreeMap::new();
    for line in code.lines() {
        let Some(uses) = line.trim().trim_start_matches("- ").strip_prefix("uses:") else {
            continue;
        };
        let (action, version) = uses
            .split_once(" # ")
            .unwrap_or_else(|| panic!("no version comment: {line}"));
        let (repo, sha) = action.trim().split_once('@').expect("action@sha");
        assert!(
            sha.len() == 40 && sha.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')),
            "{repo} must be pinned to a full commit SHA, not {sha}"
        );
        assert!(!version.trim().is_empty(), "{line}");
        // One version of each action in the whole file.
        assert_eq!(*pins.entry(repo).or_insert(uses), uses, "{repo}");
    }
    assert_eq!(pins.len(), 9, "{pins:?}");
    // A bare SHA says nothing about the toolchain, so each use names it.
    for name in job_names(&code) {
        for step in steps(job(&code, name)) {
            if step.contains("uses: dtolnay/rust-toolchain@") {
                assert!(step.contains("\n          toolchain: stable\n"), "{name}");
            }
        }
    }
}

#[test]
fn publish_jobs_get_only_the_token_rights_they_need() {
    let code = publish_code();
    assert_eq!(permissions(&code, ""), ["contents: read"]);
    let jobs = [
        // Pushes the tag.
        ("pin-release-tag", vec!["contents: write"]),
        // Creates the draft and uploads to it.
        ("publish-tauri", vec!["contents: write"]),
        // Reads the draft, which GitHub shows only to a token that can write.
        ("check-updater-manifest", vec!["contents: write"]),
        ("build-android", vec!["contents: read"]),
        // Uploads to the draft; reads this run's artifact.
        ("publish-android", vec!["contents: write", "actions: read"]),
    ];
    assert_eq!(job_names(&code), jobs.each_ref().map(|(name, _)| *name));
    for (name, rights) in jobs {
        let job = job(&code, name);
        assert_eq!(permissions(job, "    "), rights, "{name}");
        // Only the job that pushes the tag keeps the token in the git config.
        let keep = name == "pin-release-tag";
        let checkouts: Vec<&str> = steps(job)
            .into_iter()
            .filter(|s| s.contains("uses: actions/checkout@"))
            .collect();
        assert_eq!(checkouts.len(), 1, "{name}");
        assert!(
            checkouts[0].contains(&format!("\n          persist-credentials: {keep}\n")),
            "{name}"
        );
        assert_eq!(job.contains("git push"), keep, "{name}");
    }
}

#[test]
fn signing_secrets_reach_one_step_each() {
    let code = publish_code();
    let secret_of = |text: &str| -> Vec<String> {
        text.lines()
            .filter(|l| l.contains("secrets") && !l.contains("${{ secrets.GITHUB_TOKEN }}"))
            .map(|l| l.trim().to_string())
            .collect()
    };
    // Nothing at workflow or job level, where every step would get it.
    let head = code.split_once("\njobs:\n").unwrap().0;
    assert!(secret_of(head).is_empty(), "{:?}", secret_of(head));
    let mut found = Vec::new();
    for name in job_names(&code) {
        let job = job(&code, name);
        let head = job.split_once("    steps:\n").unwrap().0;
        assert!(secret_of(head).is_empty(), "{name}: {:?}", secret_of(head));
        for step in steps(job) {
            let secrets = secret_of(step);
            if !secrets.is_empty() {
                let title = step.lines().next().unwrap().to_string();
                found.push((name.to_string(), title, secrets));
            }
            // Later steps would get a value written there.
            if step.contains("GITHUB_ENV") || step.contains("GITHUB_OUTPUT") {
                assert!(!step.contains("ANDROID_KEY"), "{name}: {step}");
                assert!(!step.contains("TAURI_SIGNING"), "{name}: {step}");
            }
        }
    }
    let same = |name: &str| format!("{name}: ${{{{ secrets.{name} }}}}");
    assert_eq!(
        found,
        [
            (
                "publish-tauri".to_string(),
                "name: Build installer and draft GitHub release".to_string(),
                vec![same("TAURI_SIGNING_PRIVATE_KEY")]
            ),
            (
                "publish-android".to_string(),
                "name: Sign the release APK".to_string(),
                vec![
                    same("ANDROID_KEYSTORE_BASE64"),
                    same("ANDROID_KEY_ALIAS"),
                    same("ANDROID_KEYSTORE_PASSWORD")
                ]
            ),
        ]
    );
}

#[test]
fn the_android_key_never_meets_third_party_code() {
    let code = publish_code();
    let build = job(&code, "build-android");
    assert!(!build.contains("secrets."), "the build job has no secrets");
    assert!(build.contains("\n          ENDZONE_ALLOW_UNSIGNED_RELEASE: \"1\"\n"));

    let sign = job(&code, "publish-android");
    for step in steps(sign) {
        if let Some((_, action)) = step.split_once("uses: ") {
            assert!(action.starts_with("actions/checkout@"), "{step}");
        }
    }
    for tool in ["npm ", "npx ", "cargo ", "gradlew", "keystore.properties"] {
        assert!(!sign.contains(tool), "publish-android runs {tool}");
    }

    // The key goes right after signing, also when that failed or the run was cancelled.
    let titles: Vec<&str> = steps(sign)
        .iter()
        .map(|s| s.lines().next().unwrap())
        .collect();
    let at = |name: &str| {
        let title = format!("name: {name}");
        titles.iter().position(|t| *t == title).expect(name)
    };
    let delete = at("Delete the Android signing key");
    assert_eq!(delete, at("Sign the release APK") + 1);
    assert!(delete < at("Upload APK to draft GitHub release"));
    let delete = step(sign, "Delete the Android signing key");
    assert!(delete.contains("\n        if: always()\n"));
    assert!(delete.contains("rm -f \"$RUNNER_TEMP/endzone-release.jks\""));
    assert!(step(sign, "Sign the release APK")
        .contains("KEYSTORE=\"$RUNNER_TEMP/endzone-release.jks\""));
}

/// Runs the shell of publish.yml's Android steps with stand-ins for apksigner, zipalign and gh. Real
/// signing needs the real key, so only a publish run covers that.
#[cfg(target_os = "linux")]
mod android_steps {
    use super::{job, publish_code, step};
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Output};

    /// Writes down how it was called and whether the key file was there, then does as told.
    const APKSIGNER: &str = r#"#!/bin/bash
printf '%s\n' "$@" >> "$RUNNER_TEMP/apksigner.args"
if [ "$1" = sign ]; then
  stat -c %a "$RUNNER_TEMP/endzone-release.jks" > "$RUNNER_TEMP/key.mode"
  cat "$RUNNER_TEMP/endzone-release.jks" > "$RUNNER_TEMP/key.seen"
  printf '%s' "$ANDROID_KEYSTORE_PASSWORD" > "$RUNNER_TEMP/password.seen"
  while [ $# -gt 1 ]; do [ "$1" = --out ] && echo signed > "$2"; shift; done
fi
echo "$STUB_CERTS"
exit "${STUB_EXIT:-0}"
"#;
    const ZIPALIGN: &str = "#!/bin/bash\nexit 0\n";
    const GH: &str = "#!/bin/bash\necho \"$*\" >> \"$RUNNER_TEMP/gh.calls\"\n";

    struct Runner(PathBuf);

    impl Drop for Runner {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    impl Runner {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("endzone-publish-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            let runner = Self(dir);
            for (path, body) in [
                ("sdk/build-tools/9.0.0/apksigner", "#!/bin/bash\nexit 9\n"),
                ("sdk/build-tools/36.0.0/apksigner", APKSIGNER),
                ("sdk/build-tools/36.0.0/zipalign", ZIPALIGN),
                ("bin/gh", GH),
                ("unsigned/endzone-unsigned.apk", "unsigned"),
            ] {
                runner.write(path, body);
            }
            runner
        }

        fn write(&self, path: &str, body: &str) {
            let path = self.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, body).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }

        fn read(&self, path: &str) -> Option<String> {
            std::fs::read_to_string(self.0.join(path)).ok()
        }

        fn exists(&self, path: &str) -> bool {
            self.0.join(path).exists()
        }

        /// A step's `run: |` script, started as GitHub does.
        fn run(&self, job_name: &str, step_name: &str, env: &[(&str, &str)]) -> Output {
            let code = publish_code();
            let script: String = step(job(&code, job_name), step_name)
                .split_once("        run: |\n")
                .expect("run: |")
                .1
                .lines()
                .map(|l| l.strip_prefix("          ").unwrap_or("").to_string() + "\n")
                .collect();
            let path = std::env::var("PATH").unwrap();
            Command::new("bash")
                .args(["-e", "-c", &script])
                .current_dir(&self.0)
                .env_clear()
                .env("PATH", format!("{}:{path}", self.0.join("bin").display()))
                .env("RUNNER_TEMP", &self.0)
                .env("GITHUB_OUTPUT", self.0.join("output"))
                .env("ANDROID_HOME", self.0.join("sdk"))
                .envs(env.iter().copied())
                .output()
                .unwrap()
        }

        fn sign(&self, extra: &[(&str, &str)]) -> Output {
            let mut env = vec![
                // "not a key"
                ("ANDROID_KEYSTORE_BASE64", "bm90IGEga2V5\n"),
                ("ANDROID_KEY_ALIAS", "release\r\n"),
                ("ANDROID_KEYSTORE_PASSWORD", "pa ss\\$word\n"),
            ];
            env.extend(extra);
            self.run("publish-android", "Sign the release APK", &env)
        }
    }

    fn text(out: &Output) -> String {
        String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr)
    }

    #[test]
    fn signing_keeps_the_password_off_the_command_line_and_removes_the_key() {
        let runner = Runner::new("sign");
        let out = runner.sign(&[]);
        assert!(out.status.success(), "{}", text(&out));
        assert!(!text(&out).contains("word"), "{}", text(&out));
        assert_eq!(runner.read("key.seen").unwrap(), "not a key");
        assert_eq!(runner.read("key.mode").unwrap(), "600\n");
        assert_eq!(runner.read("password.seen").unwrap(), "pa ss\\$word");
        let args = runner.read("apksigner.args").unwrap();
        assert!(args.contains("--ks-key-alias\nrelease\n"), "{args}");
        assert!(!args.contains("word"), "{args}");
        assert!(runner.exists("signed/endzone-release.apk"));
        assert!(!runner.exists("endzone-release.jks"));
    }

    #[test]
    fn a_failed_signing_removes_the_key_too() {
        let runner = Runner::new("sign-fails");
        let out = runner.sign(&[("STUB_EXIT", "1")]);
        assert!(!out.status.success());
        assert!(runner.exists("key.seen"), "{}", text(&out));
        assert!(!runner.exists("endzone-release.jks"));
    }

    #[test]
    fn a_missing_secret_stops_before_anything_is_written() {
        for name in [
            "ANDROID_KEYSTORE_BASE64",
            "ANDROID_KEY_ALIAS",
            "ANDROID_KEYSTORE_PASSWORD",
        ] {
            let runner = Runner::new(&format!("no-{name}"));
            let out = runner.sign(&[(name, "")]);
            assert!(!out.status.success(), "{name}");
            assert!(text(&out).contains("There is no debug-signed fallback."));
            assert!(!runner.exists("apksigner.args"), "{name}");
            assert!(!runner.exists("endzone-release.jks"), "{name}");
        }
    }

    #[test]
    fn only_one_unsigned_apk_leaves_the_build_job() {
        let stage = |name: &str, apks: &[&str]| {
            let runner = Runner::new(name);
            std::fs::remove_dir_all(runner.0.join("unsigned")).unwrap();
            let dir = "src-tauri/gen/android/app/build/outputs/apk/universal/release";
            std::fs::create_dir_all(runner.0.join(dir)).unwrap();
            for apk in apks {
                runner.write(&format!("{dir}/{apk}"), apk);
            }
            let out = runner.run("build-android", "Stage the unsigned APK", &[]);
            let staged = runner.read("unsigned/endzone-unsigned.apk");
            assert_eq!(out.status.success(), staged.is_some(), "{}", text(&out));
            staged
        };
        let unsigned = "app-universal-release-unsigned.apk";
        let signed = "app-universal-release.apk";
        assert_eq!(stage("stage", &[unsigned]).as_deref(), Some(unsigned));
        assert_eq!(stage("stage-none", &[]), None);
        assert_eq!(stage("stage-signed", &[signed]), None);
        assert_eq!(stage("stage-both", &[unsigned, signed]), None);
    }

    #[test]
    fn an_unsigned_or_debug_signed_apk_never_reaches_the_draft() {
        let upload = |name: &str, env: &[(&str, &str)]| {
            let runner = Runner::new(name);
            runner.write("signed/endzone-release.apk", "apk");
            let mut all = vec![("VERSION", "1.2.3"), ("NOTES", "notes")];
            all.extend(env);
            let out = runner.run(
                "publish-android",
                "Upload APK to draft GitHub release",
                &all,
            );
            (out.status.success(), runner.read("gh.calls"))
        };
        let (ok, calls) = upload("upload", &[("STUB_CERTS", "CN=EndZone")]);
        assert!(ok);
        let calls = calls.unwrap();
        assert!(calls.contains("release upload v1.2.3 "), "{calls}");
        assert!(calls.contains("/EndZone-1.2.3-android-aarch64.apk --clobber"));
        assert_eq!(
            upload("upload-unsigned", &[("STUB_EXIT", "1")]),
            (false, None)
        );
        assert_eq!(
            upload(
                "upload-debug",
                &[("STUB_CERTS", "CN=Android Debug, O=Android")]
            ),
            (false, None)
        );
    }

    #[test]
    fn a_runner_without_apksigner_says_so() {
        let runner = Runner::new("no-tools");
        std::fs::remove_dir_all(runner.0.join("sdk/build-tools")).unwrap();
        std::fs::create_dir_all(Path::new(&runner.0).join("sdk/build-tools")).unwrap();
        let out = runner.sign(&[]);
        assert!(!out.status.success());
        assert!(text(&out).contains("No apksigner under"), "{}", text(&out));
        assert!(!runner.exists("endzone-release.jks"));
    }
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
fn job_and_step_readers() {
    let wf = "permissions:\n  contents: read\n\njobs:\n  one:\n    permissions:\n      contents: write # why\n      actions: read\n    steps:\n      - uses: a/b@c\n      - name: Two\n        run: |\n          echo 2\n\n  # About three.\n  three:\n    steps:\n      - run: echo 3\n";
    assert_eq!(job_names(wf), ["one", "three"]);
    assert_eq!(permissions(wf, ""), ["contents: read"]);
    let one = job(wf, "one");
    assert!(!one.contains("About three"));
    assert_eq!(
        permissions(one, "    "),
        ["contents: write", "actions: read"]
    );
    assert_eq!(steps(one).len(), 2);
    assert!(step(one, "Two").contains("echo 2"));
    assert_eq!(steps(job(wf, "three")), ["run: echo 3\n"]);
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
