//! RSS 2.0, RSS 1.0 and Atom, read with `quick-xml` (namespaces resolved by URI).
//!
//! `content:encoded` and Atom `content` are skipped and never stored. The body
//! cap, the event cap and the depth cap all refuse a document rather than
//! spending memory on it. Dates stay raw here; [`super::date`] interprets them.

use quick_xml::events::{BytesStart, Event};
use quick_xml::name::ResolveResult;
use quick_xml::reader::NsReader;
use quick_xml::Error as XmlError;

pub use super::config::{MAX_FEED_BYTES, MAX_ITEMS_PER_FEED};
const MAX_EVENTS: usize = 200_000;
const MAX_DEPTH: usize = 32;
const MAX_TITLE_CHARS: usize = 200;

const MEDIA: &str = "http://search.yahoo.com/mrss/";
const CONTENT_NS: &str = "http://purl.org/rss/1.0/modules/content/";
const DC: &str = "http://purl.org/dc/elements/1.1/";
const ATOM: &str = "http://www.w3.org/2005/Atom";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FeedKind {
    Rss2,
    Rss1,
    Atom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImgHint {
    Enclosure,
    Media,
    Thumbnail,
    FromDescription,
    EnclosureText,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawItem {
    pub guid: String,
    pub link: String,
    pub title: String,
    pub description_html: String,
    pub author: String,
    pub categories: Vec<String>,
    pub published_raw: String,
    pub image_urls: Vec<(String, ImgHint)>,
    pub source_url: String,
    pub source_name: String,
    pub publisher: String,
    /// `isPermaLink` was not "false", so an empty link can fall back to `guid`.
    pub permalink: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawFeed {
    pub kind: FeedKind,
    pub title: String,
    pub site_link: String,
    pub items: Vec<RawItem>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseError {
    Doctype,
    NotAFeed { kind: &'static str },
    Xml(String),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Cap {
    None,
    Title,
    Link,
    Desc,
    Date,
    Author,
    Cat,
    Enc,
    Source,
    Publisher,
}

struct El {
    local: String,
}

struct Item {
    guid: String,
    link: String,
    title: String,
    description_html: String,
    author: String,
    categories: Vec<String>,
    published_raw: String,
    image_urls: Vec<(String, ImgHint)>,
    source_url: String,
    source_name: String,
    publisher: String,
    permalink: bool,
}

impl Item {
    fn new() -> Self {
        Self {
            guid: String::new(),
            link: String::new(),
            title: String::new(),
            description_html: String::new(),
            author: String::new(),
            categories: Vec::new(),
            published_raw: String::new(),
            image_urls: Vec::new(),
            source_url: String::new(),
            source_name: String::new(),
            publisher: String::new(),
            permalink: true,
        }
    }

    fn finish(mut self) -> Option<RawItem> {
        self.title = trim_ws(&self.title);
        if self.title.is_empty() {
            return None;
        }
        self.title = cap_chars(&self.title, MAX_TITLE_CHARS);
        self.link = trim_ws(&self.link);
        self.guid = trim_ws(&self.guid);
        if self.link.is_empty() && self.permalink && looks_http(&self.guid) {
            self.link = self.guid.clone();
        }
        self.description_html = trim_ws(&self.description_html);
        for src in img_srcs(&self.description_html) {
            if !self.image_urls.iter().any(|(u, _)| u == &src) {
                self.image_urls.push((src, ImgHint::FromDescription));
            }
        }
        self.author = trim_ws(&self.author);
        self.published_raw = trim_ws(&self.published_raw);
        self.source_url = trim_ws(&self.source_url);
        self.source_name = trim_ws(&self.source_name);
        self.publisher = trim_ws(&self.publisher);
        Some(RawItem {
            guid: self.guid,
            link: self.link,
            title: self.title,
            description_html: self.description_html,
            author: self.author,
            categories: self.categories,
            published_raw: self.published_raw,
            image_urls: self.image_urls,
            source_url: self.source_url,
            source_name: self.source_name,
            publisher: self.publisher,
            permalink: self.permalink,
        })
    }
}

pub fn parse(input: &[u8]) -> Result<RawFeed, ParseError> {
    read(input, false)
}

/// [`parse`], keeping character references: `Q&amp;A` reads `Q&A`. The XML reader reports them as
/// events of their own, which [`parse`] passes over, so its text loses them. Clip feeds use this
/// one (ez-028); news keeps the reading its stored stories were made with.
pub fn parse_with_refs(input: &[u8]) -> Result<RawFeed, ParseError> {
    read(input, true)
}

fn read(input: &[u8], refs: bool) -> Result<RawFeed, ParseError> {
    if input.len() > MAX_FEED_BYTES {
        return Err(ParseError::NotAFeed { kind: "too_big" });
    }
    let decoded = decode_to_utf8(input);
    let mut reader = NsReader::from_reader(decoded.as_slice());
    reader.config_mut().expand_empty_elements = true;
    let mut kind: Option<FeedKind> = None;
    let mut feed_title = String::new();
    let mut site_link = String::new();
    let mut items = Vec::new();
    let mut stack: Vec<El> = Vec::new();
    let mut item: Option<Item> = None;
    let mut buf = String::new();
    let mut cap = Cap::None;
    let mut skip_at: Option<usize> = None;
    let mut events = 0usize;
    let mut rooted = false;

    loop {
        events += 1;
        if events > MAX_EVENTS {
            return Err(ParseError::NotAFeed { kind: "events" });
        }
        let (ns, ev) = reader.read_resolved_event().map_err(xml_err)?;
        match ev {
            Event::DocType(_) => return Err(ParseError::Doctype),
            Event::Eof => break,
            Event::Start(e) => {
                let local = local_of(&e);
                let ns_s = ns_of(&ns);
                if !rooted {
                    kind = Some(match local.as_str() {
                        "rss" => FeedKind::Rss2,
                        "RDF" => FeedKind::Rss1,
                        "feed" => FeedKind::Atom,
                        _ => return Err(ParseError::NotAFeed { kind: "root" }),
                    });
                    rooted = true;
                }
                stack.push(El {
                    local: local.clone(),
                });
                if stack.len() > MAX_DEPTH {
                    return Err(ParseError::NotAFeed { kind: "deep" });
                }
                if skip_at.is_some() {
                    continue;
                }
                if should_skip(&local, &ns_s) {
                    skip_at = Some(stack.len());
                    cap = Cap::None;
                    buf.clear();
                    continue;
                }
                let in_item = item.is_some();
                let parent = stack.iter().rev().nth(1).map(|p| p.local.as_str());
                if !in_item && (local == "item" || local == "entry") {
                    if items.len() < MAX_ITEMS_PER_FEED {
                        item = Some(Item::new());
                    } else {
                        skip_at = Some(stack.len());
                    }
                    continue;
                }
                if item.is_none() {
                    cap = match local.as_str() {
                        "title" => Cap::Title,
                        "link" if ns_s != ATOM => Cap::Link,
                        _ => Cap::None,
                    };
                    if local == "link" && ns_s == ATOM && site_link.is_empty() {
                        if let Some(href) = attr(&e, "href") {
                            let rel = attr(&e, "rel").unwrap_or_default();
                            if rel.is_empty() || rel == "alternate" {
                                site_link = href;
                            }
                        }
                    }
                    buf.clear();
                    continue;
                }
                // An Atom <source> repeats the origin feed's id, title, updated and link;
                // none of them belongs to this entry.
                if stack[..stack.len() - 1].iter().any(|p| p.local == "source") {
                    cap = Cap::None;
                    continue;
                }
                let it = item.as_mut().unwrap();
                match (ns_s.as_str(), local.as_str()) {
                    // Only the item's own title: a <media:title> or a title nested in another
                    // element (both can come first) is not the headline (Dec 10 audit E6).
                    (ns, "title") if ns != MEDIA && matches!(parent, Some("item" | "entry")) => {
                        begin(&mut cap, &mut buf, Cap::Title)
                    }
                    (ns, "link") if ns != ATOM => begin(&mut cap, &mut buf, Cap::Link),
                    (ATOM, "link") | ("", "link") if kind == Some(FeedKind::Atom) => {
                        if let Some(href) = attr(&e, "href") {
                            let rel = attr(&e, "rel").unwrap_or_default();
                            let typ = attr(&e, "type").unwrap_or_default();
                            if (rel.is_empty() || rel == "alternate") && it.link.is_empty() {
                                it.link = href;
                            } else if rel == "enclosure" && image_type(&typ) {
                                push_img(it, href, ImgHint::Enclosure);
                            }
                        }
                        cap = Cap::None;
                    }
                    (_, "guid") | (ATOM, "id") => {
                        it.permalink = attr(&e, "isPermaLink")
                            .map(|v| !v.eq_ignore_ascii_case("false"))
                            .unwrap_or(true);
                        // Captured as a link; `flush` stores it as the guid by element name.
                        begin(&mut cap, &mut buf, Cap::Link);
                    }
                    (_, "description") | (ATOM, "summary") | ("", "summary") => {
                        begin(&mut cap, &mut buf, Cap::Desc)
                    }
                    (_, "pubDate") | (DC, "date") | (ATOM, "published") | (ATOM, "updated") => {
                        begin(&mut cap, &mut buf, Cap::Date)
                    }
                    (DC, "creator") | (_, "author") if parent != Some("author") => {
                        begin(&mut cap, &mut buf, Cap::Author)
                    }
                    (_, "name") if parent == Some("author") => {
                        begin(&mut cap, &mut buf, Cap::Author)
                    }
                    (_, "category") => {
                        if let Some(term) = attr(&e, "term") {
                            let term = trim_ws(&term);
                            if !term.is_empty() {
                                it.categories.push(term);
                            }
                            cap = Cap::None;
                        } else {
                            begin(&mut cap, &mut buf, Cap::Cat);
                        }
                    }
                    (_, "enclosure") => {
                        if let Some(url) = attr(&e, "url") {
                            let typ = attr(&e, "type").unwrap_or_default();
                            if image_type(&typ) {
                                push_img(it, url, ImgHint::Enclosure);
                            }
                            cap = Cap::None;
                        } else {
                            begin(&mut cap, &mut buf, Cap::Enc);
                        }
                    }
                    (MEDIA, "content") => {
                        if let Some(url) = attr(&e, "url") {
                            let typ = attr(&e, "type").unwrap_or_default();
                            let medium = attr(&e, "medium").unwrap_or_default();
                            if image_type(&typ) || medium.eq_ignore_ascii_case("image") {
                                push_img(it, url, ImgHint::Media);
                            }
                        }
                        cap = Cap::None;
                    }
                    (MEDIA, "thumbnail") => {
                        if let Some(url) = attr(&e, "url") {
                            push_img(it, url, ImgHint::Thumbnail);
                        }
                        cap = Cap::None;
                    }
                    (_, "source") => {
                        if let Some(url) = attr(&e, "url") {
                            it.source_url = url;
                        }
                        begin(&mut cap, &mut buf, Cap::Source);
                    }
                    (DC, "publisher") => begin(&mut cap, &mut buf, Cap::Publisher),
                    _ => cap = Cap::None,
                }
            }
            Event::End(e) => {
                let local = e.local_name().as_ref().to_string();
                let depth = stack.len();
                if skip_at == Some(depth) {
                    skip_at = None;
                    stack.pop();
                    cap = Cap::None;
                    buf.clear();
                    if local == "item" || local == "entry" {
                        item = None;
                    }
                    continue;
                }
                if cap != Cap::None {
                    flush(
                        &local,
                        cap,
                        &buf,
                        &mut item,
                        &mut feed_title,
                        &mut site_link,
                    );
                    cap = Cap::None;
                    buf.clear();
                }
                if local == "item" || local == "entry" {
                    if let Some(done) = item.take() {
                        if let Some(raw) = done.finish() {
                            items.push(raw);
                        }
                    }
                }
                stack.pop();
            }
            Event::Text(t) => append_text(&mut buf, cap, skip_at, t.as_ref(), true),
            Event::CData(t) => append_text(&mut buf, cap, skip_at, t.as_ref(), false),
            Event::GeneralRef(r) if refs => {
                append_text(&mut buf, cap, skip_at, &format!("&{};", r.as_ref()), true)
            }
            _ => {}
        }
    }
    let kind = kind.ok_or(ParseError::NotAFeed { kind: "root" })?;
    Ok(RawFeed {
        kind,
        title: trim_ws(&feed_title),
        site_link: trim_ws(&site_link),
        items,
    })
}

fn begin(cap: &mut Cap, buf: &mut String, next: Cap) {
    *cap = next;
    buf.clear();
}

/// Keep the first value: set `slot` only while it is still empty.
fn fill_empty(slot: &mut String, text: String) {
    if slot.is_empty() {
        *slot = text;
    }
}

fn flush(
    local: &str,
    cap: Cap,
    buf: &str,
    item: &mut Option<Item>,
    feed_title: &mut String,
    site_link: &mut String,
) {
    let text = buf.to_string();
    let Some(it) = item.as_mut() else {
        match cap {
            Cap::Title if feed_title.is_empty() => *feed_title = text,
            Cap::Link if site_link.is_empty() => *site_link = text,
            _ => {}
        }
        return;
    };
    match cap {
        Cap::Title if it.title.is_empty() => it.title = text,
        // A guid / id never falls through to the link arm, even when a second one comes along.
        Cap::Link if local == "guid" || local == "id" => fill_empty(&mut it.guid, text),
        Cap::Link if it.link.is_empty() => it.link = text,
        Cap::Desc if it.description_html.is_empty() => it.description_html = text,
        // Atom: `published`, else `updated`, whichever comes first in the entry.
        Cap::Date if local == "published" && !text.trim().is_empty() => it.published_raw = text,
        Cap::Date if it.published_raw.is_empty() => it.published_raw = text,
        Cap::Author if it.author.is_empty() => it.author = text,
        Cap::Cat => {
            let t = trim_ws(&text);
            if !t.is_empty() {
                it.categories.push(t);
            }
        }
        Cap::Enc => {
            let t = trim_ws(&text);
            if looks_http(&t) {
                push_img(it, t, ImgHint::EnclosureText);
            }
        }
        Cap::Source if it.source_name.is_empty() => it.source_name = text,
        Cap::Publisher if it.publisher.is_empty() => it.publisher = text,
        _ => {}
    }
}

fn append_text(buf: &mut String, cap: Cap, skip_at: Option<usize>, raw: &str, escaped: bool) {
    if skip_at.is_some() || cap == Cap::None {
        return;
    }
    if escaped {
        match quick_xml::escape::unescape(raw) {
            Ok(cow) => buf.push_str(&cow),
            Err(_) => buf.push_str(raw),
        }
    } else {
        buf.push_str(raw);
    }
}

fn should_skip(local: &str, ns: &str) -> bool {
    (ns == CONTENT_NS && local == "encoded") || (ns == ATOM && local == "content")
}

fn push_img(it: &mut Item, url: String, hint: ImgHint) {
    let url = trim_ws(&url);
    if url.is_empty() || it.image_urls.iter().any(|(u, _)| u == &url) {
        return;
    }
    it.image_urls.push((url, hint));
}

fn image_type(t: &str) -> bool {
    let t = t.trim();
    t.is_empty() || t.to_ascii_lowercase().starts_with("image/")
}

fn looks_http(s: &str) -> bool {
    let s = s.trim();
    s.starts_with("https://") || s.starts_with("http://")
}

fn local_of(e: &BytesStart) -> String {
    e.local_name().as_ref().to_string()
}

fn ns_of(r: &ResolveResult) -> String {
    match r {
        ResolveResult::Bound(ns) => ns.0.to_string(),
        _ => String::new(),
    }
}

fn attr(e: &BytesStart, name: &str) -> Option<String> {
    let a = e.try_get_attribute(name).ok().flatten()?;
    Some(
        a.normalized_value(quick_xml::XmlVersion::Explicit1_0)
            .unwrap_or_default()
            .into_owned(),
    )
}

fn xml_err(e: XmlError) -> ParseError {
    ParseError::Xml(e.to_string())
}

fn trim_ws(s: &str) -> String {
    s.trim_matches(|c: char| c.is_whitespace()).to_string()
}

fn cap_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    s.chars().take(max).collect()
}

/// Quoted `src` values of the `<img>` tags in teaser HTML. Other tags (`<script>`, `<iframe>`,
/// `<video>`) never name a picture (Dec 10 audit E10).
fn img_srcs(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    while let Some(at) = lower[from..].find("<img") {
        let tag_start = from + at + 4;
        let Some(len) = lower[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + len;
        from = tag_end;
        let tag = &lower[tag_start..tag_end];
        if !tag.starts_with(|c: char| c.is_ascii_whitespace() || c == '/') {
            continue; // `<imgfoo>`, not an image tag
        }
        let mut i = 0;
        while let Some(rel) = tag[i..].find("src=") {
            let at = i + rel;
            i = at + 4;
            if !tag[..at].ends_with(|c: char| c.is_ascii_whitespace()) {
                continue; // `data-src=` and the like
            }
            let Some(quote) = tag[i..].chars().next().filter(|q| *q == '"' || *q == '\'') else {
                continue;
            };
            let value_start = tag_start + i + 1;
            if let Some(n) = html[value_start..tag_end].find(quote) {
                let src = html[value_start..value_start + n].trim();
                if !src.is_empty() {
                    out.push(src.to_string());
                }
            }
            break;
        }
    }
    out
}

fn decode_to_utf8(input: &[u8]) -> Vec<u8> {
    let head_end = input.len().min(200);
    let head = String::from_utf8_lossy(&input[..head_end]);
    let enc = encoding_attr(&head).unwrap_or("");
    let enc_l = enc.to_ascii_lowercase();
    if enc_l.contains("iso-8859-1") || enc_l.contains("latin1") || enc_l.contains("windows-1252") {
        let text: String = input.iter().copied().map(latin1_char).collect();
        // Relabel the XML declaration only; a headline that names an encoding stays as written.
        let prolog_end = if text.starts_with("<?xml") {
            text.find("?>").map_or(0, |i| i + 2)
        } else {
            0
        };
        let (prolog, rest) = text.split_at(prolog_end);
        return format!("{}{rest}", prolog.replacen(enc, "UTF-8", 1)).into_bytes();
    }
    input.to_vec()
}

fn encoding_attr(head: &str) -> Option<&str> {
    let lower = head.to_ascii_lowercase();
    let key = "encoding=";
    let at = lower.find(key)?;
    let rest = &head[at + key.len()..];
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let rest = &rest[1..];
    let end = rest.find(quote)?;
    Some(&rest[..end])
}

fn latin1_char(b: u8) -> char {
    // Windows-1252 for the range ISO-8859-1 leaves as controls. Printable
    // Latin-1 (é, ü, …) is the same in both encodings.
    const CP1252: [char; 32] = [
        '\u{20AC}', '\u{0081}', '\u{201A}', '\u{0192}', '\u{201E}', '\u{2026}', '\u{2020}',
        '\u{2021}', '\u{02C6}', '\u{2030}', '\u{0160}', '\u{2039}', '\u{0152}', '\u{008D}',
        '\u{017D}', '\u{008F}', '\u{0090}', '\u{2018}', '\u{2019}', '\u{201C}', '\u{201D}',
        '\u{2022}', '\u{2013}', '\u{2014}', '\u{02DC}', '\u{2122}', '\u{0161}', '\u{203A}',
        '\u{0153}', '\u{009D}', '\u{017E}', '\u{0178}',
    ];
    if (0x80..0xA0).contains(&b) {
        CP1252[(b - 0x80) as usize]
    } else {
        b as char
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fix(name: &str) -> Vec<u8> {
        let mut p = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        p.push("fixtures/news");
        p.push(name);
        std::fs::read(&p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()))
    }

    #[test]
    fn rss_item_keeps_teaser_image_author_categories() {
        let feed = parse(&fix("rss2-espn-like.xml")).unwrap();
        assert_eq!(feed.kind, FeedKind::Rss2);
        assert_eq!(feed.title, "Example desk");
        assert_eq!(feed.items.len(), 1);
        let it = &feed.items[0];
        assert_eq!(it.title, "Fictional State edges Example Tech in overtime");
        assert!(it.description_html.contains("teaser"));
        assert!(it.published_raw.contains("EST"));
        assert!(it.link.contains("news.example"));
        assert_eq!(it.author, "A. Reporter");
        assert_eq!(it.categories, vec!["Fictional".to_string()]);
        assert!(it
            .image_urls
            .iter()
            .any(|(u, h)| { h == &ImgHint::Media && u.contains("img.example/overtime") }));
    }

    #[test]
    fn atom_entry_prefers_summary_over_content() {
        let feed = parse(&fix("atom-sbnation-like.xml")).unwrap();
        assert_eq!(feed.kind, FeedKind::Atom);
        assert_eq!(feed.items.len(), 2);
        assert!(feed.items[0].description_html.contains("short summary"));
        assert!(!feed.items[0].description_html.contains("BODY-MARKER"));
        assert!(feed.items[1].description_html.is_empty());
        assert!(feed
            .items
            .iter()
            .all(|i| !i.description_html.contains("BODY-MARKER")));
    }

    #[test]
    fn content_encoded_is_never_a_teaser() {
        let feed = parse(&fix("rss2-yahoo-like.xml")).unwrap();
        let blob = format!("{feed:?}");
        assert!(!blob.contains("BODY-MARKER"));
    }

    #[test]
    fn rss1_rdf_items_parse() {
        let feed = parse(&fix("rss1-rdf.xml")).unwrap();
        assert_eq!(feed.kind, FeedKind::Rss1);
        assert_eq!(feed.items.len(), 1);
        assert_eq!(feed.items[0].author, "A. Reporter");
        assert!(feed.items[0].published_raw.contains("2026-12-11"));
    }

    #[test]
    fn cbs_whitespace_is_trimmed() {
        let feed = parse(&fix("rss2-cbs-like.xml")).unwrap();
        let it = &feed.items[0];
        assert_eq!(it.title, "Example Tech keeps the ball late");
        assert!(!it.title.starts_with(' ') && !it.title.contains('\n'));
        assert!(it
            .image_urls
            .iter()
            .any(|(u, h)| h == &ImgHint::Media && u.contains("img.example")));
    }

    #[test]
    fn ncaa_cdata_enclosure_text_is_an_image() {
        let feed = parse(&fix("rss2-ncaa-like.xml")).unwrap();
        let it = &feed.items[0];
        assert!(it.guid.is_empty());
        assert!(it
            .image_urls
            .iter()
            .any(|(u, h)| { h == &ImgHint::EnclosureText && u.contains("img.example/pic") }));
        assert!(it
            .image_urls
            .iter()
            .any(|(_, h)| h == &ImgHint::FromDescription));
    }

    #[test]
    fn sidearm_thumbnail_kept() {
        let feed = parse(&fix("rss2-sidearm-like.xml")).unwrap();
        assert!(feed.items[0]
            .image_urls
            .iter()
            .any(|(_, h)| h == &ImgHint::Thumbnail));
        assert!(feed.items[1].description_html.is_empty());
    }

    #[test]
    fn yahoo_source_and_categories_kept() {
        let feed = parse(&fix("rss2-yahoo-like.xml")).unwrap();
        let it = &feed.items[0];
        assert!(it.source_url.contains("feeds.example.org"));
        assert!(it.author.contains("A. Reporter"));
        assert!(it.publisher.contains("Example desk"));
        assert!(it.categories.iter().any(|c| c == "Fictional"));
        assert!(it.categories.len() >= 2);
    }

    #[test]
    fn doctype_is_refused() {
        let err = parse(&fix("doctype-bomb.xml")).unwrap_err();
        assert_eq!(err, ParseError::Doctype);
    }

    #[test]
    fn deep_nesting_is_refused() {
        let mut xml = String::from(
            r#"<?xml version="1.0"?><rss><channel><item><title>Nest</title><description>"#,
        );
        for _ in 0..40 {
            xml.push_str("<a>");
        }
        xml.push('x');
        for _ in 0..40 {
            xml.push_str("</a>");
        }
        xml.push_str("</description></item></channel></rss>");
        let err = parse(xml.as_bytes()).unwrap_err();
        assert_eq!(err, ParseError::NotAFeed { kind: "deep" });
    }

    #[test]
    fn event_cap_is_enforced() {
        let mut xml = String::from(r#"<?xml version="1.0"?><rss><channel>"#);
        for i in 0..120_000 {
            xml.push_str(&format!("<b n=\"{i}\"/>"));
        }
        xml.push_str("</channel></rss>");
        let err = parse(xml.as_bytes()).unwrap_err();
        assert_eq!(err, ParseError::NotAFeed { kind: "events" });
    }

    #[test]
    fn items_beyond_200_are_ignored() {
        let mut xml = String::from(r#"<?xml version="1.0"?><rss><channel>"#);
        for i in 0..250 {
            xml.push_str(&format!("<item><title>Story {i}</title></item>"));
        }
        xml.push_str("</channel></rss>");
        let feed = parse(xml.as_bytes()).unwrap();
        assert_eq!(feed.items.len(), 200);
        assert_eq!(feed.items[0].title, "Story 0");
        assert_eq!(feed.items[199].title, "Story 199");
    }

    #[test]
    fn latin1_feed_decodes() {
        let feed = parse(&fix("rss2-latin1.xml")).unwrap();
        assert!(feed.items[0].title.contains('é'));
        assert!(feed.items[0].title.contains('ü'));
    }

    #[test]
    fn latin1_relabels_only_the_declaration() {
        let mut body =
            b"<?xml version=\"1.0\" encoding=\"windows-1252\"?><rss><channel><item><title>Caf"
                .to_vec();
        body.push(0xE9);
        body.extend_from_slice(
            b" fixes its windows-1252 and ISO-8859-1 bugs</title></item></channel></rss>",
        );
        let feed = parse(&body).unwrap();
        assert_eq!(
            feed.items[0].title,
            "Caf\u{e9} fixes its windows-1252 and ISO-8859-1 bugs"
        );
    }

    #[test]
    fn atom_source_does_not_replace_the_entry_id_or_date() {
        let body = br#"<feed xmlns="http://www.w3.org/2005/Atom"><entry>
            <title>Entry</title><id>tag:desk.example,2026:entry-1</id>
            <link href="https://desk.example/entry-1"/>
            <source><id>tag:wire.example,2026:feed</id><title>Wire</title>
              <updated>2026-12-01T00:00:00Z</updated><link href="https://wire.example/"/></source>
            <updated>2026-12-09T12:00:00Z</updated>
          </entry></feed>"#;
        let feed = parse(body).unwrap();
        let it = &feed.items[0];
        assert_eq!(it.guid, "tag:desk.example,2026:entry-1");
        assert_eq!(it.title, "Entry");
        assert_eq!(it.link, "https://desk.example/entry-1");
        assert_eq!(it.published_raw, "2026-12-09T12:00:00Z");
    }

    #[test]
    fn only_img_tags_name_a_teaser_picture() {
        // Dec 10 audit E10: any `src=` used to count, so a script or frame URL was fetched.
        let html = r#"<script src="https://x.example/a.js"></script>
            <iframe src='https://x.example/frame'></iframe><video src="https://x.example/v.mp4">
            <img data-src="https://x.example/lazy.jpg" src="https://img.example/a.jpg">
            <IMG alt="b" SRC='https://img.example/b.png'/><imgx src="https://x.example/no.jpg">"#;
        assert_eq!(
            img_srcs(html),
            ["https://img.example/a.jpg", "https://img.example/b.png"]
        );
    }

    #[test]
    fn a_media_title_before_the_title_is_not_the_headline() {
        let body = br#"<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
            <media:title>Photo caption</media:title>
            <media:content url="https://img.example/a.jpg"><media:title>Inner</media:title></media:content>
            <title>The real headline</title>
          </item></channel></rss>"#;
        let feed = parse(body).unwrap();
        assert_eq!(feed.items[0].title, "The real headline");
    }

    #[test]
    fn atom_published_wins_over_an_earlier_updated() {
        let body = br#"<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>T</title>
            <updated>2026-12-09T15:00:00Z</updated><published>2026-12-09T09:00:00Z</published>
          </entry></feed>"#;
        let feed = parse(body).unwrap();
        assert_eq!(feed.items[0].published_raw, "2026-12-09T09:00:00Z");
    }

    #[test]
    fn unknown_root_is_not_a_feed() {
        let err = parse(b"<html><body>A home page.</body></html>").unwrap_err();
        assert_eq!(err, ParseError::NotAFeed { kind: "root" });
        let err = parse(b"<nope/>").unwrap_err();
        assert_eq!(err, ParseError::NotAFeed { kind: "root" });
    }

    #[test]
    fn media_prefix_resolves_by_uri() {
        let feed = parse(&fix("rss2-media-prefix.xml")).unwrap();
        assert!(feed.items[0]
            .image_urls
            .iter()
            .any(|(_, h)| h == &ImgHint::Media));
    }
}
