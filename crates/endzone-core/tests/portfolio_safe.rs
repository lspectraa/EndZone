//! Portfolio-safe rails, enforced: scan the repo's code, fixtures, UI and docs for real
//! network / league / conference / team names and for piracy or sports-add-on names.
//!
//! The ESPN *data adapter* is a required, opt-in, personal-use feature, so that one name is
//! allowed. Everything else on the list must never appear (whole-word, case-insensitive).
//!
//! Team logos (ADR-003 amendment, 2026-11-17): logos the data adapters deliver at runtime are
//! on by default, so logo fields, logo parsing and the shell's logo cache are not blocked here.
//! What we author stays fictional: the term scan below still covers code, fixtures and docs, and
//! no logo image file may be committed with the app (logos only ever come from the feeds).

use std::fs;
use std::path::{Path, PathBuf};

/// Single words (matched as whole words, case-insensitive).
const DENY_WORDS: &[&str] = &[
    // Platforms / tools / sites associated with unlicensed streams.
    "stremio",
    "torrentio",
    "acestream",
    "streameast",
    "sportsurge",
    "crackstreams",
    "methstreams",
    "buffstreams",
    "realdebrid",
    "jackett",
    "prowlarr",
    "popcorntime",
    // Networks / leagues spelled out.
    "peacock",
    // Real schools mentioned in the research notes.
    "lsu",
    "texas",
    "arkansas",
    "alabama",
    "michigan",
    "ohio",
    "clemson",
    "notre",
    "oregon",
    "georgia",
    // League slugs, any case. words() lowercases, so these catch the lowercase forms.
    "nfl",
    "nba",
    "nhl",
    "mlb",
    "wnba",
    "mls",
    "ncaa",
    // The top-division acronym. The data adapter's classification query is the one exception.
    "fbs",
    // Baseball: league and minor-league slugs, tracking and network brands.
    "milb",
    "mlbtv",
    "statcast",
    "nesn",
    "masn",
    // Baseball club nicknames and ballparks that are not everyday words.
    "yankees",
    "dodgers",
    "cubs",
    "mets",
    "astros",
    "braves",
    "phillies",
    "padres",
    "mariners",
    "orioles",
    "brewers",
    "marlins",
    "rockies",
    "diamondbacks",
    "dbacks",
    "fenway",
    "wrigley",
];

/// Acronyms (whole words, case-sensitive, so code like `acc` / `sec` doesn't trip it).
const DENY_UPPER: &[&str] = &[
    "NFL", "NCAA", "SEC", "ACC", "ABC", "CBS", "NBC", "FOX", "TNT", "ESPN2", "ESPNU", "LSU", "MLB",
    "TBS", "FS1", "SNY", "FBS",
];

/// Brand names checked only in prose (docs, HTML): code may name the `RedZone` reason enum.
const DENY_PROSE_WORDS: &[&str] = &["redzone"];

/// Phrases (whitespace-normalized, case-insensitive substring).
const DENY_PHRASES: &[&str] = &[
    "big ten",
    "big 12",
    "sec network",
    "acc network",
    "fox sports",
    "red zone channel",
    "goal line channel",
    "real-debrid",
    "popcorn time",
    "youtube tv",
    // Baseball clubs, events and regional networks.
    "red sox",
    "white sox",
    "blue jays",
    "world series",
    "bally sports",
    "yes network",
    "mlb network",
    "marquee sports",
    "spectrum sportsnet",
    "sunday night baseball",
    "baseball tonight",
    "cy young",
];

const SCAN: &[&str] = &[
    "crates/endzone-core/src",
    "crates/endzone-core/fixtures",
    "src-tauri/src",
    "src-tauri/tauri.conf.json",
    "src",
    "docs",
    "README.md",
    "AGENTS.md",
    "CLAUDE.md",
    "index.html",
    "package.json",
];

const EXTS: &[&str] = &[
    "rs", "json", "ts", "tsx", "css", "md", "html", "m3u", "m3u8", "txt", "toml",
];

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap()
}

fn collect(p: &Path, out: &mut Vec<PathBuf>) {
    if p.is_dir() {
        for e in fs::read_dir(p).unwrap() {
            let e = e.unwrap().path();
            let name = e.file_name().unwrap().to_string_lossy().to_string();
            if name == "node_modules" || name == "target" || name == "dist" || name == "screenshots"
            {
                continue;
            }
            collect(&e, out);
        }
    } else if p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTS.contains(&e))
    {
        out.push(p.to_path_buf());
    }
}

/// Lowercased words. A hyphenated word counts whole and by its parts, so a compound like
/// "name-themed" can't hide a denied name.
fn words(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for w in text
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .filter(|w| !w.is_empty())
    {
        let w = w.to_ascii_lowercase();
        if w.contains('-') {
            out.extend(w.split('-').filter(|p| !p.is_empty()).map(str::to_string));
        }
        out.push(w);
    }
    out
}

#[test]
fn no_real_names_or_piracy_terms_anywhere() {
    let root = repo_root();
    let mut files = vec![];
    for s in SCAN {
        let p = root.join(s);
        if p.exists() {
            collect(&p, &mut files);
        }
    }
    assert!(
        files.len() > 20,
        "scanner found too few files: {}",
        files.len()
    );
    let me = Path::new(file!()).file_name().unwrap();
    let mut hits = vec![];
    for f in files {
        if f.file_name() == Some(me) {
            continue;
        }
        let Ok(text) = fs::read_to_string(&f) else {
            continue;
        };
        let ws = words(&text);
        let provider_query = f.ends_with("data/cfbd.rs");
        for d in DENY_WORDS {
            if provider_query && *d == "fbs" {
                continue;
            }
            if ws.iter().any(|w| w == d) {
                hits.push(format!("{}: word '{d}'", f.display()));
            }
        }
        let raw: Vec<&str> = text
            .split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
            .collect();
        for d in DENY_UPPER {
            if provider_query && *d == "FBS" {
                continue;
            }
            if raw.iter().any(|w| w == d) {
                hits.push(format!("{}: acronym '{d}'", f.display()));
            }
        }
        let prose = matches!(
            f.extension().and_then(|e| e.to_str()),
            Some("md") | Some("html")
        );
        if prose {
            for d in DENY_PROSE_WORDS {
                if ws.iter().any(|w| w == d) {
                    hits.push(format!("{}: word '{d}'", f.display()));
                }
            }
        }
        let norm = text
            .to_ascii_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        for p in DENY_PHRASES {
            if norm.contains(p) {
                hits.push(format!("{}: phrase '{p}'", f.display()));
            }
        }
    }
    assert!(
        hits.is_empty(),
        "portfolio-safe rail violations:\n{}",
        hits.join("\n")
    );
}

#[test]
fn no_bundled_source_lists() {
    // No M3U/playlist or add-on list may ship outside test fixtures.
    let root = repo_root();
    let mut files = vec![];
    for s in ["src", "src-tauri/src", "public"] {
        let p = root.join(s);
        if p.exists() {
            collect(&p, &mut files);
        }
    }
    for f in files {
        let ext = f.extension().and_then(|e| e.to_str()).unwrap_or("");
        assert!(
            ext != "m3u" && ext != "m3u8",
            "bundled playlist: {}",
            f.display()
        );
        let text = fs::read_to_string(&f).unwrap_or_default();
        for url in manifest_urls(&text) {
            let host = url.split('/').nth(2).unwrap_or("");
            assert!(
                host.ends_with("example.org")
                    || host.ends_with("example.com")
                    || host.ends_with("example.net"),
                "possible bundled add-on URL {url} in {}",
                f.display()
            );
        }
    }
}

/// Manifest URLs in a file. A nearby `example.` does not excuse a different host.
fn manifest_urls(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find("/manifest.json") {
        let start = rest[..i].rfind(['"', '\'']).map(|s| s + 1).unwrap_or(0);
        let url = &rest[start..i + "/manifest.json".len()];
        if url.starts_with("http://") || url.starts_with("https://") {
            out.push(url.to_string());
        }
        rest = &rest[i + "/manifest.json".len()..];
    }
    out
}

#[test]
fn league_slugs_match_in_any_case() {
    for sample in ["nfl", "NFL", "Nfl", "/hockey/nhl/scoreboard"] {
        let ws = words(sample);
        assert!(
            ws.iter().any(|w| w == "nfl" || w == "nhl"),
            "{sample} -> {ws:?}"
        );
    }
}

/// Whole-word or phrase hit, the way the main scan checks text.
fn denied(text: &str) -> bool {
    let ws = words(text);
    let norm = text
        .to_ascii_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    DENY_WORDS.iter().any(|d| ws.iter().any(|w| w == d))
        || DENY_PHRASES.iter().any(|p| norm.contains(p))
}

#[test]
fn baseball_terms_match_in_any_case() {
    for sample in [
        "Yankees",
        "DODGERS",
        "the cubs won",
        "Mets-themed",
        "/baseball/mlb/scoreboard",
        "MiLB",
        "StatCast",
        "Red   Sox",
        "WHITE SOX",
        "Blue\nJays",
        "World Series",
        "Bally Sports",
        "YES Network",
    ] {
        assert!(denied(sample), "{sample} should be denied");
    }
    // Fictional schools and generic baseball words stay allowed.
    for ok in [
        "Lakeshire",
        "Ember Ridge",
        "Bot 8th · runners on 2nd & 3rd",
        "Pitching change",
        "Doubleheader game 2",
        "baseball",
        "no-hit watch",
    ] {
        assert!(!denied(ok), "{ok} should be allowed");
    }
}

#[test]
fn a_placeholder_host_does_not_excuse_another_manifest() {
    let text = "see example.org and also \"https://cdn.example.org/manifest.json\" plus \"https://other.invalid/manifest.json\"";
    let urls = manifest_urls(text);
    assert_eq!(urls.len(), 2);
    assert!(urls[0].contains("example.org"));
    assert!(urls[1].contains("other.invalid"));
}

/// Image files committed with the app. The app icon set and the favicon are EndZone's own.
fn bundled_images(root: &Path) -> Vec<PathBuf> {
    fn walk(p: &Path, out: &mut Vec<PathBuf>) {
        let Ok(rd) = fs::read_dir(p) else { return };
        for e in rd.flatten() {
            let path = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if path.is_dir() {
                if name != "node_modules" && name != "target" && name != "dist" {
                    walk(&path, out);
                }
            } else if path.extension().and_then(|x| x.to_str()).is_some_and(|x| {
                ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "ico"]
                    .contains(&x.to_ascii_lowercase().as_str())
            }) {
                out.push(path);
            }
        }
    }
    let mut out = vec![];
    for dir in [
        "src",
        "public",
        "crates/endzone-core/src",
        "crates/endzone-core/fixtures",
    ] {
        walk(&root.join(dir), &mut out);
    }
    out
}

#[test]
fn no_logo_image_files_ship_with_the_app() {
    let root = repo_root();
    let allowed = [root.join("public/favicon.png")];
    let extra: Vec<String> = bundled_images(&root)
        .into_iter()
        .filter(|p| !allowed.contains(p))
        .map(|p| p.display().to_string())
        .collect();
    assert!(
        extra.is_empty(),
        "team logos come from the data feeds at runtime; no image files ship with the app: {extra:?}"
    );
}

#[test]
fn logo_code_and_fixture_hosts_are_allowed() {
    // The amendment allows logo fields and the cache; the scan must not trip on them.
    for ok in [
        "team logo",
        "logo cache",
        "best_logo",
        "logos: Vec<EspnLogo>",
        "500-dark",
        "https://cdn.example.org/lks/500-dark/1.png",
        "ezlogo://localhost/0123",
    ] {
        assert!(!denied(ok), "{ok} should be allowed");
    }
}
