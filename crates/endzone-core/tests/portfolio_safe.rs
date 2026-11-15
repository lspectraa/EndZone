//! Portfolio-safe rails, enforced: scan the repo's code, fixtures, UI and docs for real
//! network / league / conference / team names and for piracy or sports-add-on names.
//!
//! The ESPN *data adapter* is a required, opt-in, personal-use feature, so that one name is
//! allowed. Everything else on the list must never appear (whole-word, case-insensitive).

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
];

/// Acronyms (whole words, case-sensitive, so code like `acc` / `sec` doesn't trip it).
const DENY_UPPER: &[&str] = &[
    "NFL", "NCAA", "SEC", "ACC", "ABC", "CBS", "NBC", "FOX", "TNT", "ESPN2", "ESPNU", "LSU",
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
    "rs", "json", "ts", "tsx", "css", "md", "html", "m3u", "txt", "toml",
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

fn words(text: &str) -> Vec<String> {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .filter(|w| !w.is_empty())
        .map(|w| w.to_ascii_lowercase())
        .collect()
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
        for d in DENY_WORDS {
            if ws.iter().any(|w| w == d) {
                hits.push(format!("{}: word '{d}'", f.display()));
            }
        }
        let raw: Vec<&str> = text
            .split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
            .collect();
        for d in DENY_UPPER {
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
        assert!(
            !text.contains("/manifest.json\"") || text.contains("example."),
            "possible bundled add-on URL in {}",
            f.display()
        );
    }
}
