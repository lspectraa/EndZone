//! The two promises EndZone still makes about what ships (Nov 28 audit, E6):
//!
//! - "EndZone ships with no sources" (`sources::SHIPS_EMPTY`, ADR-003): no playlist file and no
//!   add-on manifest address is bundled with the app. Placeholder `example.*` hosts in code and
//!   tests are fine.
//! - No logo image files ship: team logos only ever come from the data feeds at runtime.
//!
//! This is not a source restriction or a name denylist (AGENTS.md "Source restrictions"): what a
//! user adds is up to them. It only checks the repo's own files.

use std::fs;
use std::path::{Path, PathBuf};

const EXTS: &[&str] = &[
    "rs", "json", "ts", "tsx", "js", "css", "md", "html", "m3u", "m3u8", "txt", "toml",
];

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap()
}

fn skipped_dir(name: &str) -> bool {
    matches!(name, "node_modules" | "target" | "dist" | "screenshots")
}

fn collect(p: &Path, out: &mut Vec<PathBuf>) {
    if p.is_dir() {
        for e in fs::read_dir(p).unwrap() {
            let e = e.unwrap().path();
            let name = e.file_name().unwrap().to_string_lossy().to_string();
            if !skipped_dir(&name) {
                collect(&e, out);
            }
        }
    } else if p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTS.contains(&e.to_ascii_lowercase().as_str()))
    {
        out.push(p.to_path_buf());
    }
}

/// Manifest URLs in a file. A nearby `example.` does not excuse a different host.
fn manifest_urls(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find("/manifest.json") {
        let start = rest[..i]
            .rfind(['"', '\'', '`'])
            .map(|s| s + 1)
            .unwrap_or(0);
        let url = &rest[start..i + "/manifest.json".len()];
        if url.starts_with("http://") || url.starts_with("https://") {
            out.push(url.to_string());
        }
        rest = &rest[i + "/manifest.json".len()..];
    }
    out
}

/// The URL is not a real address: an `example.*` host, or placeholder text such as the
/// "https://…/manifest.json" hint in an input.
fn placeholder_host(url: &str) -> bool {
    let host = url.split('/').nth(2).unwrap_or("");
    let host = host.rsplit('@').next().unwrap_or(host);
    let host = host.split(':').next().unwrap_or(host);
    let hostname = host.contains('.')
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    !hostname
        || ["example.org", "example.com", "example.net"]
            .iter()
            .any(|p| host == *p || host.ends_with(&format!(".{p}")))
}

/// Stream addresses in playlist text (`#EXTINF` lines) embedded in a source file: anything
/// http(s) that ends in `.m3u8` / `.ts` or calls `/get.php`.
fn playlist_stream_urls(text: &str) -> Vec<String> {
    if !text.contains("#EXTINF") {
        return Vec::new();
    }
    let mut out = Vec::new();
    for (i, _) in text.match_indices("http") {
        let rest = &text[i..];
        if !(rest.starts_with("http://") || rest.starts_with("https://")) {
            continue;
        }
        let end = rest
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '`' | '<' | ')' | '\\'))
            .unwrap_or(rest.len());
        let url = &rest[..end];
        let path = url.split(['?', '#']).next().unwrap_or(url);
        if path.ends_with(".m3u8") || path.ends_with(".ts") || path.contains("/get.php") {
            out.push(url.to_string());
        }
    }
    out
}

/// Problems with the files under `dirs`: a playlist file, a manifest URL on a real host, or
/// playlist text naming a stream on a real host. Rust `#[cfg(test)]` items are skipped: they
/// never ship.
fn bundled_source_lists(root: &Path, dirs: &[&str]) -> Vec<String> {
    let mut files = vec![];
    for s in dirs {
        let p = root.join(s);
        if p.exists() {
            collect(&p, &mut files);
        }
    }
    let mut problems = vec![];
    for f in files {
        let ext = f
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext == "m3u" || ext == "m3u8" {
            problems.push(format!("bundled playlist: {}", f.display()));
            continue;
        }
        let mut text = fs::read_to_string(&f).unwrap_or_default();
        if ext == "rs" {
            text = production_rust(&text);
        }
        for url in manifest_urls(&text) {
            if !placeholder_host(&url) {
                problems.push(format!("bundled add-on URL {url} in {}", f.display()));
            }
        }
        for url in playlist_stream_urls(&text) {
            if !placeholder_host(&url) {
                problems.push(format!("bundled playlist stream {url} in {}", f.display()));
            }
        }
    }
    problems
}

#[test]
fn no_bundled_source_lists() {
    let problems = bundled_source_lists(
        &repo_root(),
        &["src", "src-tauri/src", "public", "crates/endzone-core/src"],
    );
    assert!(
        problems.is_empty(),
        "EndZone ships with no sources: {problems:?}"
    );
}

#[test]
fn a_placeholder_host_does_not_excuse_another_manifest() {
    let text = "see example.org and also \"https://cdn.example.org/manifest.json\" plus \"https://other.invalid/manifest.json\"";
    let urls = manifest_urls(text);
    assert_eq!(urls.len(), 2);
    assert!(placeholder_host(&urls[0]));
    assert!(!placeholder_host(&urls[1]));
    assert!(!placeholder_host(
        "https://example.org.other.invalid/manifest.json"
    ));
    assert!(!placeholder_host("https://notexample.org/manifest.json"));
    assert!(placeholder_host("https://…/manifest.json"), "an input hint");
}

#[test]
fn the_source_list_check_catches_a_bundled_playlist_and_manifest() {
    let dir = std::env::temp_dir().join(format!("ez-ships-empty-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("public")).unwrap();
    fs::create_dir_all(dir.join("src")).unwrap();
    fs::write(
        dir.join("src/ok.ts"),
        "'https://addons.example.net/x/manifest.json'",
    )
    .unwrap();
    assert!(bundled_source_lists(&dir, &["src", "public"]).is_empty());
    fs::write(dir.join("public/default.m3u"), "#EXTM3U\n").unwrap();
    fs::write(
        dir.join("src/defaults.ts"),
        "export const A = \"https://real-host.invalid/manifest.json\";",
    )
    .unwrap();
    let problems = bundled_source_lists(&dir, &["src", "public"]);
    assert_eq!(problems.len(), 2, "{problems:?}");
    // Dec 8 audit E7: core code ships too, and playlist text can hide in a string.
    fs::remove_file(dir.join("public/default.m3u")).unwrap();
    fs::remove_file(dir.join("src/defaults.ts")).unwrap();
    fs::create_dir_all(dir.join("core")).unwrap();
    fs::write(
        dir.join("core/addons.rs"),
        "pub const A: &str = \"https://real-host.invalid/manifest.json\";\n\
         #[cfg(test)]\nmod tests { const B: &str = \"https://test-only.invalid/manifest.json\"; }\n",
    )
    .unwrap();
    fs::write(
        dir.join("src/inline.ts"),
        "const L = `#EXTM3U\n#EXTINF:-1,x\nhttps://real-host.invalid/a.m3u8\n#EXTINF:-1,y\nhttps://s.example.com/b.m3u8`;",
    )
    .unwrap();
    let problems = bundled_source_lists(&dir, &["src", "public", "core"]);
    let _ = fs::remove_dir_all(&dir);
    assert_eq!(problems.len(), 2, "{problems:?}");
    assert!(
        problems.iter().all(|p| p.contains("real-host.invalid")),
        "{problems:?}"
    );
}

/// Image files committed with the app. The app icon set and the favicon are EndZone's own.
fn bundled_images(root: &Path) -> Vec<PathBuf> {
    fn walk(p: &Path, out: &mut Vec<PathBuf>) {
        let Ok(rd) = fs::read_dir(p) else { return };
        for e in rd.flatten() {
            let path = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if path.is_dir() {
                if !skipped_dir(&name) {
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

/// Drop `#[cfg(test)]` items so a migration test may name a removed key.
fn production_rust(text: &str) -> String {
    let mut out = String::new();
    let mut depth = 0i32;
    let mut in_str = false;
    let mut escape = false;
    let mut in_line = false;
    let mut window = String::new();
    let mut skipping: Option<i32> = None;
    let mut saw_brace = false;
    for c in text.chars() {
        if in_line {
            if c == '\n' {
                in_line = false;
            }
            if skipping.is_none() {
                out.push(c);
            }
            continue;
        }
        if in_str {
            if escape {
                escape = false;
            } else if c == '\\' {
                escape = true;
            } else if c == '"' {
                in_str = false;
            }
            if skipping.is_none() {
                out.push(c);
            }
            continue;
        }
        if c == '"' {
            in_str = true;
            if skipping.is_none() {
                out.push(c);
                window.push(c);
            }
            continue;
        }
        if c == '/' && window.ends_with('/') {
            in_line = true;
            if skipping.is_none() {
                out.push(c);
            }
            continue;
        }
        if c == '{' {
            depth += 1;
            if skipping.is_some() {
                saw_brace = true;
            }
        }
        if let Some(parent) = skipping {
            if !saw_brace && c == ';' {
                skipping = None;
                window.clear();
                continue;
            }
            if c == '}' {
                depth -= 1;
            }
            if saw_brace && depth <= parent {
                skipping = None;
                saw_brace = false;
                window.clear();
            }
            continue;
        }
        if c == '}' {
            depth -= 1;
        }
        out.push(c);
        window.push(c);
        if window.len() > 24 {
            window.remove(0);
        }
        if window.ends_with("#[cfg(test)]") {
            out.truncate(out.len() - "#[cfg(test)]".len());
            skipping = Some(depth);
            saw_brace = false;
            window.clear();
        }
    }
    out
}

const SPOILER_NEEDLES: &[&str] = &[
    "spoilerFree",
    "spoiler_free",
    "SpoilerSafe",
    "spoiler_safe",
    "data-spoiler",
    "withoutSpoilerMode",
    "SPOILER_NOTE",
    "SPOILER_LINE",
];

fn spoiler_hits(root: &Path) -> Vec<String> {
    let mut dirs = vec!["src".to_string(), "src-tauri/src".to_string()];
    if let Ok(crates) = fs::read_dir(root.join("crates")) {
        for e in crates.flatten() {
            let src = e.path().join("src");
            if src.is_dir() {
                dirs.push(src.strip_prefix(root).unwrap().display().to_string());
            }
        }
    }
    let mut files = vec![];
    for d in &dirs {
        let p = root.join(d);
        if p.exists() {
            collect(&p, &mut files);
        }
    }
    let mut hits = vec![];
    for f in files {
        let name = f.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name.ends_with(".test.ts") || name.ends_with(".test.tsx") {
            continue;
        }
        let text = fs::read_to_string(&f).unwrap_or_default();
        let ext = f.extension().and_then(|e| e.to_str()).unwrap_or("");
        let scanned = if ext == "rs" {
            production_rust(&text)
        } else {
            text
        };
        for needle in SPOILER_NEEDLES {
            if scanned.contains(needle) {
                hits.push(format!("{} contains {needle}", f.display()));
            }
        }
    }
    hits
}

#[test]
fn no_spoiler_free_left() {
    let hits = spoiler_hits(&repo_root());
    assert!(hits.is_empty(), "spoiler-free mode is gone: {hits:?}");
}

fn looks_like_feed_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let host = lower.split('/').nth(2).unwrap_or("");
    // example.* are fixtures. purl.org and w3.org are XML namespace URIs
    // (RSS 1.0, content, Dublin Core, Atom), not feeds the app fetches.
    if host == "example.org"
        || host.ends_with(".example.org")
        || host == "example.com"
        || host.ends_with(".example.com")
        || host == "example.net"
        || host.ends_with(".example.net")
        || host == "purl.org"
        || host.ends_with(".purl.org")
        || host == "w3.org"
        || host.ends_with(".w3.org")
    {
        return false;
    }
    lower.contains("/rss") || lower.contains("atom") || lower.contains(".xml")
}

#[test]
fn builtin_feeds_are_the_reviewed_table_only() {
    let root = repo_root();
    let mut dirs = vec!["src".into(), "src-tauri/src".into(), "public".into()];
    if let Ok(crates) = fs::read_dir(root.join("crates")) {
        for e in crates.flatten() {
            let src = e.path().join("src");
            if src.is_dir() {
                dirs.push(src.strip_prefix(&root).unwrap().display().to_string());
            }
        }
    }
    let allowed = root.join("crates/endzone-core/src/news/builtin.rs");
    // ez-028: the public feed address every clip channel and playlist is read from. Which
    // channels ship is `clips/presets.rs`, checked below.
    const CLIP_FEED: &str = "https://www.youtube.com/feeds/videos.xml";
    let clips = root.join("crates/endzone-core/src/clips");
    let mut files = vec![];
    for d in &dirs {
        let p = root.join(d);
        if p.exists() {
            collect(&p, &mut files);
        }
    }
    let mut hits = vec![];
    for f in files {
        if f == allowed {
            continue;
        }
        let text = fs::read_to_string(&f).unwrap_or_default();
        let mut rest = text.as_str();
        loop {
            let http = rest.find("http://");
            let https = rest.find("https://");
            let Some(i) = http.into_iter().chain(https).min() else {
                break;
            };
            let tail = &rest[i..];
            let end = tail
                .find(|c: char| {
                    c.is_whitespace() || matches!(c, '"' | '\'' | '`' | ')' | '>' | ',')
                })
                .unwrap_or(tail.len());
            let url = &tail[..end];
            let clip_feed =
                f.starts_with(&clips) && url.split('?').next().is_some_and(|u| u == CLIP_FEED);
            if looks_like_feed_url(url) && !clip_feed {
                hits.push(format!("{url} in {}", f.display()));
            }
            rest = &tail[end.max(1)..];
        }
    }
    assert!(
        hits.is_empty(),
        "feed URLs belong in news/builtin.rs (clips: clips/feed.rs): {hits:?}"
    );
    let demo = fs::read_to_string(root.join("crates/endzone-core/src/demo.rs")).unwrap();
    let news = demo.split("pub const NEWS").nth(1).unwrap_or("");
    let news = news.split("];").next().unwrap_or("");
    assert!(!news.contains("http"), "demo headlines have no URLs");
}

/// YouTube channel ids in a text: `UC` and 22 more id characters, on their own.
fn channel_ids(text: &str) -> Vec<&str> {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        .filter(|w| w.len() == 24 && w.starts_with("UC"))
        .collect()
}

/// ez-028: the clip channels that ship are the reviewed table and the browser preview's copy.
#[test]
fn clip_channels_ship_in_the_preset_table_only() {
    let root = repo_root();
    let table = root.join("crates/endzone-core/src/clips/presets.rs");
    let copy = root.join("src/lib/clipSources.ts");
    let mut files = vec![];
    for d in ["src", "src-tauri/src", "crates/endzone-core/src"] {
        collect(&root.join(d), &mut files);
    }
    let mut hits = vec![];
    for f in files {
        let name = f.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if f == table || f == copy || name == "tests.rs" || name.contains(".test.") {
            continue;
        }
        let mut text = fs::read_to_string(&f).unwrap_or_default();
        if name.ends_with(".rs") {
            text = production_rust(&text);
        }
        hits.extend(
            channel_ids(&text)
                .iter()
                .map(|id| format!("{id} in {}", f.display())),
        );
    }
    assert!(
        hits.is_empty(),
        "clip channels belong in presets.rs: {hits:?}"
    );
    let shipped = fs::read_to_string(&table).unwrap();
    assert_eq!(
        channel_ids(&shipped).len(),
        endzone_core::clips::CLIP_PRESETS.len()
    );
}

#[test]
fn agents_md_news_rule_is_current() {
    let text = fs::read_to_string(repo_root().join("AGENTS.md")).unwrap();
    assert!(text.contains("News (owner decision 2026-12-10, ADR-015)"));
    assert!(!text.contains("No bundled channel or feed lists"));
}

#[test]
fn no_logo_image_files_ship_with_the_app() {
    let root = repo_root();
    let favicon = root.join("public/favicon.png");
    // ez-011: the marquee kit is procedural sport line art (white SVG), not a team logo or a photo.
    let thumbs = root.join("src/assets/thumbs");
    // ez-067: the locked design's own surface textures (weave, film grain, light beams). They are listed
    // by name, so any other picture put beside them still fails.
    let textures = [
        "twill.svg",
        "twill-track.svg",
        "twill-hover.svg",
        "grain.png",
        "beams.webp",
    ]
    .map(|name| root.join("src/assets/slash").join(name));
    let extra: Vec<String> = bundled_images(&root)
        .into_iter()
        .filter(|p| p != &favicon)
        .filter(|p| {
            !(p.starts_with(&thumbs) && p.extension().and_then(|e| e.to_str()) == Some("svg"))
        })
        .filter(|p| !textures.contains(p))
        .map(|p| p.display().to_string())
        .collect();
    assert!(
        extra.is_empty(),
        "team logos come from the data feeds at runtime; no image files ship with the app: {extra:?}"
    );
}
