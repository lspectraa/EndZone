//! Feed HTML becomes plain text. Tags and their dangerous contents go away,
//! entities decode once, and the result is capped on a word boundary.

const DROP: &[&str] = &[
    "script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math",
];
const BLOCK: &[&str] = &[
    "p",
    "br",
    "div",
    "li",
    "tr",
    "blockquote",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
];

pub fn to_plain(html: &str, cap: usize) -> String {
    let stripped = strip_tags(html);
    let decoded = decode_entities(&stripped);
    let cleaned: String = decoded.chars().filter(|c| !is_banned(*c)).collect();
    let collapsed = collapse_ws(&cleaned);
    cap_words(&collapsed, cap)
}

/// `None` when the teaser is empty or the same words as the headline.
pub fn teaser(html: &str, headline: &str) -> Option<String> {
    let text = to_plain(html, 600);
    if text.is_empty() || text.eq_ignore_ascii_case(headline.trim()) {
        None
    } else {
        Some(text)
    }
}

fn strip_tags(html: &str) -> String {
    let b = html.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'<' {
            let ch = html[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        if html[i..].starts_with("<!--") {
            i = html[i + 4..]
                .find("-->")
                .map(|n| i + 4 + n + 3)
                .unwrap_or(html.len());
            continue;
        }
        let (name, closing, end) = tag_at(html, i);
        if name.is_empty() {
            i = end;
            continue;
        }
        let lname = name.to_ascii_lowercase();
        if !closing && DROP.iter().any(|d| *d == lname) {
            i = skip_dropped(html, end, &lname);
            continue;
        }
        if BLOCK.iter().any(|d| *d == lname) {
            out.push(' ');
        }
        i = end;
    }
    out
}

fn tag_at(html: &str, start: usize) -> (String, bool, usize) {
    let b = html.as_bytes();
    let mut i = start + 1;
    if i < b.len() && b[i] == b'/' {
        i += 1;
    }
    let closing = html.as_bytes().get(start + 1) == Some(&b'/');
    let name_at = i;
    while i < b.len() && is_name(b[i]) {
        i += 1;
    }
    let name = html[name_at..i].to_string();
    let mut quote = 0u8;
    while i < b.len() {
        let c = b[i];
        if quote != 0 {
            if c == quote {
                quote = 0;
            }
        } else if c == b'"' || c == b'\'' {
            quote = c;
        } else if c == b'>' {
            return (name, closing, i + 1);
        }
        i += 1;
    }
    (name, closing, html.len())
}

fn is_name(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b':' || c == b'-' || c == b'_'
}

fn skip_dropped(html: &str, mut i: usize, name: &str) -> usize {
    let mut depth = 1;
    while i < html.len() && depth > 0 {
        let Some(rel) = html[i..].find('<') else {
            return html.len();
        };
        i += rel;
        let (n, closing, end) = tag_at(html, i);
        if n.eq_ignore_ascii_case(name) {
            if closing {
                depth -= 1;
            } else {
                depth += 1;
            }
        }
        i = end;
    }
    i
}

fn decode_entities(s: &str) -> String {
    let mut out = String::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'&' {
            let ch = s[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        let rest = &s[i + 1..];
        let Some(semi) = rest.find(';') else {
            out.push('&');
            i += 1;
            continue;
        };
        if semi > 32 || rest.as_bytes()[..semi].contains(&b'&') {
            out.push('&');
            i += 1;
            continue;
        }
        let body = &rest[..semi];
        match decode_one(body) {
            Some(ch) => {
                out.push(ch);
                i += 1 + semi + 1;
            }
            None => {
                out.push('&');
                i += 1;
            }
        }
    }
    out
}

fn decode_one(body: &str) -> Option<char> {
    if let Some(hex) = body.strip_prefix("#x").or_else(|| body.strip_prefix("#X")) {
        let n = u32::from_str_radix(hex, 16).ok()?;
        return Some(char::from_u32(n).unwrap_or('\u{FFFD}'));
    }
    if let Some(dec) = body.strip_prefix('#') {
        let n = dec.parse::<u32>().ok()?;
        return Some(char::from_u32(n).unwrap_or('\u{FFFD}'));
    }
    Some(match body {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => '\u{00A0}',
        "ndash" => '\u{2013}',
        "mdash" => '\u{2014}',
        "lsquo" => '\u{2018}',
        "rsquo" => '\u{2019}',
        "ldquo" => '\u{201C}',
        "rdquo" => '\u{201D}',
        "hellip" => '\u{2026}',
        "copy" => '\u{00A9}',
        "reg" => '\u{00AE}',
        "trade" => '\u{2122}',
        "deg" => '\u{00B0}',
        "middot" => '\u{00B7}',
        "bull" => '\u{2022}',
        "eacute" => 'é',
        "egrave" => 'è',
        "aacute" => 'á',
        "iacute" => 'í',
        "oacute" => 'ó',
        "uacute" => 'ú',
        "ntilde" => 'ñ',
        "uuml" => 'ü',
        "ouml" => 'ö',
        "auml" => 'ä',
        "ccedil" => 'ç',
        "shy" => '\u{00AD}',
        "laquo" => '\u{00AB}',
        "raquo" => '\u{00BB}',
        "times" => '\u{00D7}',
        "divide" => '\u{00F7}',
        "pound" => '\u{00A3}',
        "yen" => '\u{00A5}',
        "euro" => '\u{20AC}',
        "sect" => '\u{00A7}',
        "para" => '\u{00B6}',
        _ => return None,
    })
}

fn is_banned(c: char) -> bool {
    let u = c as u32;
    (c.is_control() && c != '\t' && c != '\n' && c != '\r')
        || (0x202A..=0x202E).contains(&u)
        || (0x2066..=0x2069).contains(&u)
        || u == 0x200E
        || u == 0x200F
}

fn collapse_ws(s: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in s.chars() {
        if c.is_whitespace() {
            gap = true;
            continue;
        }
        if gap && !out.is_empty() {
            out.push(' ');
        }
        gap = false;
        out.push(c);
    }
    out
}

fn cap_words(s: &str, cap: usize) -> String {
    if cap == 0 || s.is_empty() {
        return String::new();
    }
    if s.chars().count() <= cap {
        return s.to_string();
    }
    let room = cap - 1;
    let cut: String = s.chars().take(room).collect();
    let boundary = cut.rfind(' ').unwrap_or(cut.len());
    let mut kept = cut[..boundary].trim_end().to_string();
    if kept.is_empty() {
        kept = cut;
    }
    kept.push('…');
    kept
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sim::Rng;

    #[test]
    fn entities_and_tags_become_plain_text() {
        assert_eq!(
            to_plain("<p>Hello&nbsp;<b>world</b>.</p>", 200),
            "Hello world."
        );
        assert_eq!(to_plain("A &mdash; B &amp; C", 200), "A — B & C");
        assert_eq!(to_plain("&#233; and &#xFC;", 200), "é and ü");
    }

    #[test]
    fn script_style_and_svg_content_dropped() {
        let html = "<p>Hi</p><script>alert(1)</script><style>x{}</style><svg><g>nope</g></svg><p>there</p>";
        let text = to_plain(html, 200);
        assert_eq!(text, "Hi there");
        assert!(!text.contains("alert"));
        assert!(!text.contains("nope"));
    }

    #[test]
    fn double_encoded_entities_decode_once() {
        assert_eq!(to_plain("Rock &amp;amp; roll", 200), "Rock &amp; roll");
        assert_eq!(to_plain("&amp;lt;script&amp;gt;", 200), "&lt;script&gt;");
        assert_eq!(
            to_plain("keep &unknown; as is", 200),
            "keep &unknown; as is"
        );
    }

    #[test]
    fn bidi_and_control_chars_removed() {
        let html = "left\u{202E}right\u{0001} and\u{200F}done";
        assert_eq!(to_plain(html, 200), "leftright anddone");
        assert!(to_plain(html, 200).chars().all(|c| !c.is_control()));
    }

    #[test]
    fn cap_cuts_at_a_word_boundary_with_ellipsis() {
        let text = "Fictional State edges Example Tech late";
        let cut = to_plain(text, 24);
        assert!(cut.ends_with('…'));
        assert!(cut.len() <= 24 || cut.chars().count() <= 24);
        assert!(!cut[..cut.len() - "…".len()].ends_with(' '));
        assert!(text.starts_with(cut.trim_end_matches('…').trim()));
        assert_eq!(to_plain("short", 200), "short");
    }

    #[test]
    fn teaser_equal_to_headline_is_dropped() {
        assert!(teaser("<b>Same Headline</b>", "same headline").is_none());
        assert!(teaser("   ", "Headline").is_none());
        assert_eq!(
            teaser("<p>A different teaser.</p>", "Headline").as_deref(),
            Some("A different teaser.")
        );
    }

    #[test]
    fn sanitizer_output_has_no_tags_or_controls() {
        let mut rng = Rng::new(0x5A17);
        let chunks = [
            "<p>",
            "</p>",
            "<script>bad()</script>",
            "<b>",
            "Fictional",
            " ",
            "&amp;",
            "<svg>x</svg>",
        ];
        for _ in 0..200 {
            let mut html = String::new();
            for _ in 0..8 {
                html.push_str(chunks[(rng.next_u64() as usize) % chunks.len()]);
            }
            let text = to_plain(&html, 200);
            assert!(!text.contains('<'), "{text}");
            assert!(!text.contains('>'), "{text}");
            assert!(text.chars().all(|c| !c.is_control() && !is_banned(c)));
        }
    }
}
