//! Android project invariants (Dec 4 audit E6, E11, E12; docs/SECURITY.md, docs/android.md).
//!
//! Reads the committed Gradle project under `gen/android` and fails `cargo test` when:
//! - the app's data (settings.json holds the user's API keys) could go to a backup or a device
//!   transfer (E6);
//! - anything but the launcher activity is exported, a FileProvider other than the one narrow
//!   update root (ADR-013, which replaced E11's "no FileProvider") or a broad shared path comes
//!   back (E11);
//! - a release build could be signed with the debug key without the explicit opt-in, or the
//!   Gradle download isn't pinned to a checksum (E12);
//! - one of the owner's stream choices is lost: cleartext in every build type, system + user CAs,
//!   mixed content allowed (ADR-012 §4). These are pinned so nobody "hardens" them by accident;
//! - one of the 0.4.0 release fixes is undone (ez-077): the target SDK that keeps the home network
//!   open, the configuration changes the activity handles, the service and Back rules, the 16 KB
//!   pages, signing from the environment, or the ML Kit disclosure.

const MANIFEST: &str = include_str!("../gen/android/app/src/main/AndroidManifest.xml");
const BACKUP_RULES: &str = include_str!("../gen/android/app/src/main/res/xml/backup_rules.xml");
const EXTRACTION_RULES: &str =
    include_str!("../gen/android/app/src/main/res/xml/data_extraction_rules.xml");
const NSC: &str = include_str!("../gen/android/app/src/main/res/xml/network_security_config.xml");
const APK_UPDATE_PATHS: &str =
    include_str!("../gen/android/app/src/main/res/xml/apk_update_paths.xml");
const TAURI_CONF: &str = include_str!("../tauri.conf.json");
const MAIN_ACTIVITY: &str =
    include_str!("../gen/android/app/src/main/java/app/endzone/desktop/MainActivity.kt");
const PLAYBACK_SERVICE: &str =
    include_str!("../gen/android/app/src/main/java/app/endzone/desktop/MediaPlaybackService.kt");
const MEDIA_PLUGIN: &str =
    include_str!("../gen/android/app/src/main/java/app/endzone/desktop/EndZoneMediaPlugin.kt");
const APP_GRADLE: &str = include_str!("../gen/android/app/build.gradle.kts");
const PROGUARD: &str = include_str!("../gen/android/app/proguard-rules.pro");
const WRAPPER: &str = include_str!("../gen/android/gradle/wrapper/gradle-wrapper.properties");
const GITIGNORE: &str = include_str!("../gen/android/.gitignore");

/// One start tag: name and `attr="value"` pairs, comments and closing tags skipped.
#[derive(Debug)]
struct Tag {
    name: String,
    attrs: Vec<(String, String)>,
}

impl Tag {
    fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }
}

/// A tiny XML start-tag reader, enough for these hand-written resource files.
fn tags(xml: &str) -> Vec<Tag> {
    let mut text = String::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<!--") {
        text.push_str(&rest[..i]);
        let end = rest[i..].find("-->").expect("closed comment") + i + 3;
        rest = &rest[end..];
    }
    text.push_str(rest);
    let mut out = Vec::new();
    for chunk in text.split('<').skip(1) {
        if chunk.starts_with('/') || chunk.starts_with('?') || chunk.starts_with('!') {
            continue;
        }
        let body = &chunk[..chunk.find('>').expect("closed tag")];
        let body = body.trim_end_matches('/');
        let name_end = body.find(|c: char| c.is_whitespace()).unwrap_or(body.len());
        let name = body[..name_end].to_string();
        let mut attrs = Vec::new();
        let mut a = &body[name_end..];
        while let Some(eq) = a.find("=\"") {
            let key = a[..eq].trim().to_string();
            let close = a[eq + 2..].find('"').expect("closed attribute") + eq + 2;
            attrs.push((key, a[eq + 2..close].to_string()));
            a = &a[close + 1..];
        }
        out.push(Tag { name, attrs });
    }
    out
}

fn application() -> Tag {
    tags(MANIFEST)
        .into_iter()
        .find(|t| t.name == "application")
        .expect("<application>")
}

const ALL_DOMAINS: [&str; 5] = ["root", "file", "database", "sharedpref", "external"];

/// The `<exclude domain=… path=…>` pairs of a rules file, or of one section of it.
fn excludes(tags: &[Tag]) -> Vec<(String, String)> {
    tags.iter()
        .filter(|t| t.name == "exclude")
        .map(|t| {
            (
                t.attr("domain").unwrap_or_default().to_string(),
                t.attr("path").unwrap_or_default().to_string(),
            )
        })
        .collect()
}

fn excludes_everything(tags: &[Tag], what: &str) {
    assert!(
        tags.iter().all(|t| t.name != "include"),
        "{what}: no <include>, it would back up only what it names, and keys could be named"
    );
    let ex = excludes(tags);
    for domain in ALL_DOMAINS {
        assert!(
            ex.contains(&(domain.to_string(), ".".to_string())),
            "{what} must exclude the whole {domain} domain: {ex:?}"
        );
    }
}

#[test]
fn android_backups_never_copy_the_settings_file() {
    let app = application();
    assert_eq!(app.attr("android:allowBackup"), Some("false"));
    assert_eq!(
        app.attr("android:fullBackupContent"),
        Some("@xml/backup_rules")
    );
    assert_eq!(
        app.attr("android:dataExtractionRules"),
        Some("@xml/data_extraction_rules")
    );

    let backup = tags(BACKUP_RULES);
    assert_eq!(backup[0].name, "full-backup-content");
    excludes_everything(&backup, "backup_rules.xml");

    // API 31+: both sections, each excluding every domain (device transfer ignores allowBackup).
    let rules = tags(EXTRACTION_RULES);
    assert_eq!(rules[0].name, "data-extraction-rules");
    for section in ["cloud-backup", "device-transfer"] {
        let start = rules
            .iter()
            .position(|t| t.name == section)
            .unwrap_or_else(|| panic!("<{section}> in data_extraction_rules.xml"));
        let end = rules[start + 1..]
            .iter()
            .position(|t| t.name != "exclude" && t.name != "include")
            .map_or(rules.len(), |n| start + 1 + n);
        excludes_everything(&rules[start + 1..end], section);
    }
}

#[test]
fn android_manifest_exports_only_the_launcher_activity() {
    let all = tags(MANIFEST);
    let exported: Vec<String> = all
        .iter()
        .filter(|t| t.attr("android:exported") == Some("true"))
        .map(|t| format!("{} {}", t.name, t.attr("android:name").unwrap_or_default()))
        .collect();
    assert_eq!(exported, ["activity .MainActivity"]);
    // Every component states it explicitly.
    for t in all
        .iter()
        .filter(|t| ["activity", "service", "receiver", "provider"].contains(&t.name.as_str()))
    {
        assert!(t.attr("android:exported").is_some(), "{t:?}");
    }
}

#[test]
fn exactly_one_narrow_file_provider_for_updates() {
    // In-app updates (Texture Manager 2's APK updater, ADR-013) need one FileProvider to hand the
    // verified APK to the system installer. Exactly that one, not exported, per-intent grants only.
    let all = tags(MANIFEST);
    let providers: Vec<&Tag> = all.iter().filter(|t| t.name == "provider").collect();
    assert_eq!(providers.len(), 1, "{providers:?}");
    let p = providers[0];
    assert_eq!(
        p.attr("android:name"),
        Some("androidx.core.content.FileProvider")
    );
    assert_eq!(
        p.attr("android:authorities"),
        Some("${applicationId}.fileprovider")
    );
    assert_eq!(p.attr("android:exported"), Some("false"));
    assert_eq!(p.attr("android:grantUriPermissions"), Some("true"));
    let meta: Vec<&Tag> = all.iter().filter(|t| t.name == "meta-data").collect();
    assert!(
        meta.iter().any(
            |m| m.attr("android:name") == Some("android.support.FILE_PROVIDER_PATHS")
                && m.attr("android:resource") == Some("@xml/apk_update_paths")
        ),
        "{meta:?}"
    );
    // Its only root is the updates dir in the app cache (Tauri's app_cache_dir() on Android is the
    // cache dir itself; android_update.rs writes cache/updates/update.apk).
    let roots: Vec<(String, Option<String>)> = tags(APK_UPDATE_PATHS)
        .into_iter()
        .filter(|t| t.name != "paths")
        .map(|t| (t.name.clone(), t.attr("path").map(str::to_string)))
        .collect();
    assert_eq!(
        roots,
        [("cache-path".to_string(), Some("updates/".to_string()))]
    );
    // The Kotlin plugin asks for the same authority.
    let plugin =
        include_str!("../gen/android/app/src/main/java/app/endzone/desktop/ApkUpdatePlugin.kt");
    assert!(plugin.contains("\"${activity.packageName}.fileprovider\""));
    let conf: serde_json::Value = serde_json::from_str(TAURI_CONF).unwrap();
    assert_eq!(conf["identifier"], "app.endzone.desktop");
    assert!(APP_GRADLE.contains("applicationId = \"app.endzone.desktop\""));
}

#[test]
fn the_installer_permission_is_the_only_install_capability() {
    let perms: Vec<String> = tags(MANIFEST)
        .into_iter()
        .filter(|t| t.name == "uses-permission")
        .filter_map(|t| t.attr("android:name").map(str::to_string))
        .collect();
    assert!(perms.contains(&"android.permission.REQUEST_INSTALL_PACKAGES".to_string()));
    // Without it the WebView ignores navigator.vibrate (the tile menu's ticks, ez-072).
    assert!(perms.contains(&"android.permission.VIBRATE".to_string()));
    // Nothing that would let the app install or delete silently, or read shared storage.
    for p in [
        "android.permission.INSTALL_PACKAGES",
        "android.permission.DELETE_PACKAGES",
        "android.permission.REQUEST_DELETE_PACKAGES",
        "android.permission.MANAGE_EXTERNAL_STORAGE",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
    ] {
        assert!(!perms.contains(&p.to_string()), "{p}");
    }
}

#[test]
fn no_broad_file_provider_paths() {
    let dir =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("gen/android/app/src/main/res/xml");
    let mut names = Vec::new();
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        names.push(path.file_name().unwrap().to_string_lossy().into_owned());
        let xml = std::fs::read_to_string(&path).unwrap();
        for t in tags(&xml) {
            if [
                "root-path",
                "external-path",
                "files-path",
                "cache-path",
                "external-files-path",
            ]
            .contains(&t.name.as_str())
            {
                let p = t.attr("path").unwrap_or_default();
                assert!(
                    t.name != "root-path" && !matches!(p, "" | "." | "/"),
                    "{}: {} path=\"{p}\" shares a whole directory",
                    path.display(),
                    t.name
                );
            }
        }
    }
    names.sort();
    assert_eq!(
        names,
        [
            "apk_update_paths.xml",
            "backup_rules.xml",
            "data_extraction_rules.xml",
            "network_security_config.xml"
        ]
    );
}

#[test]
fn the_ui_has_no_file_inputs() {
    // The generated WebChromeClient's camera-capture path needs a FileProvider; with no file
    // input in the UI it is never reached (see the manifest comment).
    fn walk(dir: &std::path::Path, hits: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, hits);
            } else if path
                .extension()
                .is_some_and(|e| e == "tsx" || e == "ts" || e == "html")
            {
                let text = std::fs::read_to_string(&path).unwrap();
                if text.contains("type=\"file\"") || text.contains("type: 'file'") {
                    hits.push(path.display().to_string());
                }
            }
        }
    }
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut hits = Vec::new();
    walk(&root.join("src"), &mut hits);
    let index = std::fs::read_to_string(root.join("index.html")).unwrap();
    if index.contains("type=\"file\"") {
        hits.push("index.html".into());
    }
    assert!(hits.is_empty(), "{hits:?}");
}

#[test]
fn android_keeps_the_owner_stream_choices() {
    // Owner decisions (ADR-012 §4, 2026-12-04): http in every build type, system + user CAs,
    // mixed content allowed. Pinned so they aren't "hardened" by accident.
    let app = application();
    assert_eq!(app.attr("android:usesCleartextTraffic"), Some("true"));
    assert_eq!(
        app.attr("android:networkSecurityConfig"),
        Some("@xml/network_security_config")
    );
    let nsc = tags(NSC);
    let base = nsc
        .iter()
        .find(|t| t.name == "base-config")
        .expect("<base-config>");
    assert_eq!(base.attr("cleartextTrafficPermitted"), Some("true"));
    let anchors: Vec<&str> = nsc
        .iter()
        .filter(|t| t.name == "certificates")
        .filter_map(|t| t.attr("src"))
        .collect();
    assert_eq!(anchors, ["system", "user"]);
    assert!(
        nsc.iter().all(|t| t.name != "domain-config"),
        "no per-domain rules"
    );
    assert!(MAIN_ACTIVITY.contains("mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW"));
}

#[test]
fn release_builds_need_a_keystore_or_an_explicit_debug_signing_opt_in() {
    // The opt-in is explicit (env or Gradle property) and the check runs before every release
    // flavor; without either, the release signing config is null, never the debug key.
    assert!(APP_GRADLE.contains(
        "providers.environmentVariable(\"ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE\").orNull == \"1\""
    ));
    assert!(APP_GRADLE.contains(
        "providers.gradleProperty(\"endzone.allowDebugSignedRelease\").orNull == \"true\""
    ));
    assert!(APP_GRADLE.contains("if (problem != null) throw GradleException(problem)"));
    assert!(APP_GRADLE.contains(
        "if (name.startsWith(\"pre\") && name.endsWith(\"ReleaseBuild\")) dependsOn(checkReleaseSigning)"
    ));
    let debug_key = APP_GRADLE
        .lines()
        .filter(|l| l.contains("signingConfigs.getByName(\"debug\")"))
        .collect::<Vec<_>>();
    assert_eq!(
        debug_key,
        ["                    allowDebugSignedRelease -> signingConfigs.getByName(\"debug\")"]
    );
    assert!(APP_GRADLE.contains("else -> null"));
    // All four keystore keys are checked before use.
    assert!(APP_GRADLE
        .contains("listOf(\"storeFile\", \"storePassword\", \"keyAlias\", \"keyPassword\")"));
    for f in [
        "keystore.properties",
        "*.jks",
        "*.keystore",
        "local.properties",
        "*.apk",
        "*.aab",
        "*.so",
    ] {
        assert!(
            GITIGNORE.lines().any(|l| l == f),
            "{f} must stay git-ignored"
        );
    }
}

/// The number after `key = ` in the app's Gradle file.
fn gradle_int(key: &str) -> u32 {
    let found: Vec<&str> = APP_GRADLE
        .lines()
        .filter_map(|l| l.trim().strip_prefix(&format!("{key} = ")))
        .collect();
    assert_eq!(found.len(), 1, "{key}: {found:?}");
    found[0].parse().unwrap()
}

/// ez-077 R1: for apps that target API 37, Android 17 blocks the home network until the user grants
/// ACCESS_LOCAL_NETWORK. That would cut off tuners, playlists, add-ons and streams at home. Going to
/// 37 needs the permission in the manifest and a prompt first.
#[test]
fn the_target_sdk_keeps_the_home_network_open() {
    assert_eq!(gradle_int("targetSdk"), 36);
    assert_eq!(gradle_int("compileSdk"), 37);
    assert!(
        !tags(MANIFEST)
            .iter()
            .any(|t| t.attr("android:name") == Some("android.permission.ACCESS_LOCAL_NETWORK")),
        "below target 37 Android grants it with INTERNET, and says not to declare it"
    );
}

/// ez-077 R10: what the docs promise is what the build installs on.
#[test]
fn the_docs_name_the_oldest_android_the_build_supports() {
    let min = gradle_int("minSdk");
    assert_eq!(
        min, 24,
        "API 24 is Android 7.0; update the docs below with it"
    );
    let clippy = std::fs::read_to_string(repo_root().join("scripts/clippy-android.mjs")).unwrap();
    assert!(clippy.contains(&format!("const API = {min};")));
    for doc in ["README.md", "docs/android.md"] {
        let text = std::fs::read_to_string(repo_root().join(doc)).unwrap();
        assert!(text.contains("Android 7.0 or newer"), "{doc}");
        for old in ["Android 8 or newer", "Android 8+"] {
            assert!(!text.contains(old), "{doc} still says {old}");
        }
    }
}

/// ez-077 R8: a change that isn't listed rebuilds the activity: the page reloads, the streams stop and
/// the media plugin stays on the old activity. This is every value of the attribute in API 37 except
/// `resourcesUnused`, which has to stand alone.
#[test]
fn no_configuration_change_rebuilds_the_activity() {
    let all = tags(MANIFEST);
    let activity = all.iter().find(|t| t.name == "activity").unwrap();
    let mut changes: Vec<&str> = activity
        .attr("android:configChanges")
        .expect("configChanges")
        .split('|')
        .collect();
    changes.sort_unstable();
    assert_eq!(
        changes,
        [
            "assetsPaths",
            "colorMode",
            "density",
            "fontScale",
            "fontWeightAdjustment",
            "grammaticalGender",
            "keyboard",
            "keyboardHidden",
            "layoutDirection",
            "locale",
            "mcc",
            "mnc",
            "navigation",
            "orientation",
            "screenLayout",
            "screenSize",
            "smallestScreenSize",
            "touchscreen",
            "uiMode",
        ]
    );
    // The WebView reads the font size only when it is created, so the activity passes a new one on.
    assert!(MAIN_ACTIVITY.contains("override fun onConfigurationChanged(newConfig: Configuration)"));
    assert!(MAIN_ACTIVITY.contains("settings?.textZoom = MediaRules.textZoom(fontScale)"));
}

/// ez-077 R7, R9, R23: the rules are in MediaRules.kt with their own JVM tests; these are the places
/// that have to use them.
#[test]
fn the_playback_service_and_back_follow_their_rules() {
    // One stopService, behind the rule: stopping a service that isn't in the foreground yet crashes.
    assert_eq!(PLAYBACK_SERVICE.matches(".stopService(").count(), 1);
    let stop = PLAYBACK_SERVICE
        .split_once("fun stop(ctx: Context) {")
        .expect("stop()")
        .1;
    let rule = stop.find("if (!MediaRules.canStopService(").expect("rule");
    assert!(rule < stop.find(".stopService(").unwrap());
    // Back leaves the activity in place on every version.
    assert!(MAIN_ACTIVITY.contains(
        "if (MediaRules.backMovesTask(Build.VERSION.SDK_INT) && moveTaskToBack(true)) return"
    ));
    // The notification permission is read again on every return to the app.
    let resume = MEDIA_PLUGIN
        .split_once("override fun onResume(activity: AppCompatActivity) {")
        .expect("onResume")
        .1;
    assert!(resume[..resume.find('}').unwrap()].contains("MediaBus.emit(\"notifications\")"));
}

/// ez-077 R11: NDK r27 links for 4 KB pages by default.
#[test]
fn the_android_library_is_aligned_to_16_kb_pages() {
    let build = include_str!("../build.rs");
    let flags = build
        .split_once("fn align_android_library() {")
        .expect("align_android_library")
        .1;
    assert!(flags.contains("std::env::var(\"CARGO_CFG_TARGET_OS\").as_deref() != Ok(\"android\")"));
    for flag in ["max-page-size", "common-page-size"] {
        assert!(flags.contains(&format!("cargo:rustc-link-arg-cdylib=-Wl,-z,{flag}=16384")));
    }
}

/// The key can come from the environment too. Gradle and scripts/android.mjs use the same names, and
/// the file wins.
#[test]
fn the_release_key_can_come_from_the_environment() {
    let script = std::fs::read_to_string(repo_root().join("scripts/android-signing.mjs")).unwrap();
    let doc = std::fs::read_to_string(repo_root().join("docs/android.md")).unwrap();
    for (key, name) in [
        ("storeFile", "ENDZONE_ANDROID_KEYSTORE_FILE"),
        ("storePassword", "ENDZONE_ANDROID_KEYSTORE_PASSWORD"),
        ("keyAlias", "ENDZONE_ANDROID_KEY_ALIAS"),
        ("keyPassword", "ENDZONE_ANDROID_KEY_PASSWORD"),
    ] {
        assert!(
            APP_GRADLE.contains(&format!("\"{key}\" to \"{name}\"")),
            "{name}"
        );
        assert!(script.contains(&format!("'{name}'")), "{name}");
        assert!(doc.contains(name), "docs/android.md should mention {name}");
    }
    assert!(APP_GRADLE.contains("if (keystoreFromFile) keystoreProperties.getProperty(key)"));
    // An incomplete setup is an error, also with the debug opt-in: both checks come before it.
    let problem = APP_GRADLE
        .split_once("val releaseSigningProblem: String? = when {")
        .expect("releaseSigningProblem")
        .1;
    let opt_in = problem
        .find("releaseKeystoreReady || allowDebugSignedRelease -> null")
        .unwrap();
    for check in [
        "keystoreGiven && keystoreMissing.isNotEmpty() ->",
        "keystoreGiven && keystoreStoreFile?.isFile != true ->",
    ] {
        assert!(problem.find(check).expect(check) < opt_in);
    }
}

/// Dec 31 audit, E1: publish.yml builds without the key and signs in another job. Only it may ask for an
/// unsigned APK, and never together with a key.
#[test]
fn only_the_release_workflow_asks_for_an_unsigned_apk() {
    const NAME: &str = "ENDZONE_ALLOW_UNSIGNED_RELEASE";
    assert!(APP_GRADLE.contains(&format!(
        "providers.environmentVariable(\"{NAME}\").orNull == \"1\""
    )));
    let problem = APP_GRADLE
        .split_once("val releaseSigningProblem: String? = when {")
        .expect("releaseSigningProblem")
        .1;
    let at = |needle: &str| problem.find(needle).expect(needle);
    let refused = at("allowUnsignedRelease && (keystoreGiven || allowDebugSignedRelease) ->");
    assert!(at("keystoreGiven && keystoreStoreFile?.isFile != true ->") < refused);
    assert!(refused < at("\n    allowUnsignedRelease -> null\n"));

    let publish =
        std::fs::read_to_string(repo_root().join(".github/workflows/publish.yml")).unwrap();
    assert_eq!(publish.matches(NAME).count(), 1);
    for file in [
        "package.json",
        "scripts/android.mjs",
        "scripts/android-signing.mjs",
        "scripts/android-dev.ps1",
        ".vscode/tasks.json",
        ".github/workflows/ci.yml",
    ] {
        let text = std::fs::read_to_string(repo_root().join(file)).unwrap();
        assert!(!text.contains(NAME), "{file}");
    }
}

/// ez-077 R5: Google's ML Kit terms ask the app to tell its users about the metrics. While the library
/// is in the build, each place that talks about privacy says so.
#[test]
fn the_text_readers_metrics_are_disclosed() {
    assert!(APP_GRADLE.contains("com.google.mlkit:text-recognition:"));
    for file in [
        "README.md",
        "docs/SECURITY.md",
        "docs/android.md",
        "src/mobile/screens/Settings.tsx",
    ] {
        let text = std::fs::read_to_string(repo_root().join(file)).unwrap();
        // Line breaks in the source don't matter.
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(text.contains("ML Kit"), "{file}");
        assert!(text.contains("usage and performance metrics"), "{file}");
        assert!(text.contains("installation ID"), "{file}");
    }
}

/// ez-040: the release build is shrunk by R8, and ML Kit creates its registrars by reflection.
/// With their constructors gone the text reader failed on every frame of every release APK, and
/// nothing said so.
#[test]
fn a_shrunk_release_build_keeps_the_text_readers_constructors() {
    assert!(APP_GRADLE.contains("com.google.mlkit:text-recognition:"));
    let rules: Vec<&str> = PROGUARD
        .lines()
        .map(str::trim)
        .filter(|l| !l.starts_with('#'))
        .collect();
    assert!(
        rules.iter().any(|l| l.starts_with(
            "-keep class * implements com.google.firebase.components.ComponentRegistrar"
        ) && l.contains("<init>();")),
        "proguard-rules.pro must keep the constructors of ML Kit's ComponentRegistrar classes"
    );
}

#[test]
fn gradle_download_is_pinned_to_a_checksum() {
    let prop = |k: &str| {
        WRAPPER
            .lines()
            .find_map(|l| l.strip_prefix(&format!("{k}=")))
            .unwrap_or_else(|| panic!("{k} in gradle-wrapper.properties"))
    };
    let url = prop("distributionUrl");
    assert!(
        url.starts_with("https\\://services.gradle.org/distributions/gradle-"),
        "{url}"
    );
    let sum = prop("distributionSha256Sum");
    assert_eq!(sum.len(), 64, "{sum}");
    assert!(sum
        .chars()
        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
    // Pinned with the version: a new distributionUrl needs its own checksum.
    if url.ends_with("gradle-9.6.1-bin.zip") {
        assert_eq!(
            sum,
            "9c0f7faeeb306cb14e4279a3e084ca6b596894089a0638e68a07c945a32c9e14"
        );
    }
}

fn repo_root() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
}

/// `docs/….md` paths named in `text` (only where `docs/` starts a path), each with the heading
/// given right after it in parentheses, as in "See docs/android.md (Release signing).".
fn doc_refs(text: &str) -> Vec<(String, Option<String>)> {
    let path_char = |c: char| c.is_ascii_alphanumeric() || "_./-".contains(c);
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(i) = text[from..].find("docs/").map(|i| from + i) {
        let tail = &text[i..];
        let len = tail.find(|c| !path_char(c)).unwrap_or(tail.len());
        let starts_path = !text[..i].ends_with(path_char);
        let path = tail[..len].trim_end_matches('.');
        if starts_path && path.ends_with(".md") {
            let heading = tail[path.len()..]
                .strip_prefix(" (")
                .and_then(|h| h.find(')').map(|end| h[..end].to_string()));
            out.push((path.to_string(), heading));
        }
        from = i + len.max("docs/".len());
    }
    out
}

/// Text files of the committed Android project and the scripts (build output and generated
/// code skipped).
fn android_project_files() -> Vec<std::path::PathBuf> {
    fn walk(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        const SKIP: &[&str] = &[
            "build",
            ".gradle",
            ".idea",
            "generated",
            "jniLibs",
            "assets",
        ];
        const EXTS: &[&str] = &["kts", "kt", "xml", "properties", "pro", "mjs", "ps1", "sh"];
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            if path.is_dir() {
                if !SKIP.contains(&name.as_str()) {
                    walk(&path, out);
                }
            } else if path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| EXTS.contains(&e))
            {
                out.push(path);
            }
        }
    }
    let mut out = Vec::new();
    walk(&repo_root().join("src-tauri/gen/android"), &mut out);
    walk(&repo_root().join("scripts"), &mut out);
    out
}

#[test]
fn docs_the_android_project_points_to_exist() {
    // Error messages and comments send people to docs/android.md (Release signing) etc. A renamed
    // doc or heading must not leave them pointing at nothing (Dec 4 audit E14).
    let mut checked = Vec::new();
    for file in android_project_files() {
        let text = std::fs::read_to_string(&file).unwrap();
        for (path, heading) in doc_refs(&text) {
            let doc = std::fs::read_to_string(repo_root().join(&path))
                .unwrap_or_else(|_| panic!("{} names {path}, which doesn't exist", file.display()));
            if let Some(h) = &heading {
                assert!(
                    doc.lines()
                        .any(|l| l.starts_with('#') && l.trim_start_matches('#').trim() == h),
                    "{} names {path} ({h}), but that heading isn't there",
                    file.display()
                );
            }
            checked.push(format!("{path} {heading:?}"));
        }
    }
    assert!(
        checked
            .iter()
            .any(|c| c == "docs/android.md Some(\"Release signing\")"),
        "{checked:?}"
    );
}

#[test]
fn doc_refs_reads_paths_and_headings() {
    assert_eq!(
        doc_refs("See docs/android.md (Release signing). Also docs/SECURITY.md, docs/adr/x.md."),
        [
            (
                "docs/android.md".to_string(),
                Some("Release signing".to_string())
            ),
            ("docs/SECURITY.md".to_string(), None),
            ("docs/adr/x.md".to_string(), None),
        ]
    );
    // Not a repo docs path, or not markdown.
    assert!(doc_refs("site/docs/a.md docs/ docs/img.png").is_empty());
}

#[test]
fn android_doc_covers_signing_and_the_android_lint() {
    let doc = std::fs::read_to_string(repo_root().join("docs/android.md")).unwrap();
    let package = std::fs::read_to_string(repo_root().join("package.json")).unwrap();
    for needle in [
        "ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1",
        "-Pendzone.allowDebugSignedRelease=true",
        "npm run android:build:sideload",
        "npm run clippy:android",
        "keystore.properties",
        "## Troubleshooting",
    ] {
        assert!(
            doc.contains(needle),
            "docs/android.md should mention {needle}"
        );
    }
    for script in ["\"android:build:sideload\":", "\"clippy:android\":"] {
        assert!(package.contains(script), "package.json {script}");
    }
}

#[test]
fn the_webview_background_uses_the_theme_colour() {
    // One source for the window colour: the Floodlight --bg token, mirrored in colors.xml.
    assert!(MAIN_ACTIVITY.contains("ContextCompat.getColor(this, R.color.floodlight_bg)"));
    assert!(!MAIN_ACTIVITY.contains("parseColor"));
    let colors = include_str!("../gen/android/app/src/main/res/values/colors.xml");
    let tokens = include_str!("../../src/theme/tokens.css");
    let floodlight = &tokens[tokens.find("[data-theme='floodlight']").unwrap()..];
    let bg = floodlight
        .lines()
        .find_map(|l| l.trim().strip_prefix("--bg:"))
        .unwrap()
        .trim()
        .trim_end_matches(';')
        .trim_start_matches('#')
        .to_ascii_uppercase();
    assert!(
        colors.contains(&format!("<color name=\"floodlight_bg\">#FF{bg}</color>")),
        "colors.xml floodlight_bg should be the Floodlight --bg (#{bg})"
    );
}

#[test]
fn tag_reader_skips_comments_and_reads_attributes() {
    let t = tags("<!-- <provider a=\"x\"/> --><a b=\"1\" c=\"two words\"/><d></d>");
    assert_eq!(t.len(), 2);
    assert_eq!(t[0].name, "a");
    assert_eq!(t[0].attr("b"), Some("1"));
    assert_eq!(t[0].attr("c"), Some("two words"));
    assert_eq!(t[1].name, "d");
}
