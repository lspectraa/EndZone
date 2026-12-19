//! Link and image URLs for a headline. Every one goes through `parse_http_url`.
//! Images have to be https. A link longer than 2048 bytes is dropped and the
//! headline stays.

use crate::sources::url::{parse_http_url, ParsedUrl};

const MAX_STORED: usize = 2048;

const TRACKING: &[&str] = &[
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "mc_cid",
    "mc_eid",
    "ocid",
    "cmpid",
    "icid",
    "ex_cid",
    "_hsenc",
    "_hsmi",
    "guccounter",
    "guce_referrer",
    "guce_referrer_sig",
    "yptr",
    "soc_src",
    "soc_trk",
];

/// Absolute http(s) form of `raw`, resolved against `base` when it is relative.
pub fn resolve_url(raw: &str, base: &str) -> String {
    let raw = raw.trim();
    if raw.is_empty() {
        return String::new();
    }
    if let Some(rest) = raw.strip_prefix("//") {
        return format!("https://{rest}");
    }
    if raw.contains("://") {
        return raw.to_string();
    }
    if let Some((scheme, _)) = raw.split_once(':') {
        if !scheme.is_empty() && !scheme.contains('/') {
            return raw.to_string();
        }
    }
    let Ok(base) = parse_http_url(base) else {
        return raw.to_string();
    };
    let origin = origin(&base);
    if let Some(path) = raw.strip_prefix('/') {
        return format!("{origin}/{path}");
    }
    let dir = base.path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    if dir.is_empty() {
        format!("{origin}/{raw}")
    } else {
        format!("{origin}{dir}/{raw}")
    }
}

pub fn clean_link(raw: &str, base: &str) -> Option<String> {
    accept(&resolve_url(raw, base), false)
}

pub fn clean_image(raw: &str, base: &str) -> Option<String> {
    accept(&resolve_url(raw, base), true)
}

/// Identity for "the same story": lowercased host, no www, no fragment, no
/// default port, tracking params gone, the rest of the query sorted, no
/// trailing slash.
pub fn canonical_key(url: &str) -> String {
    let Ok(p) = parse_http_url(url) else {
        return url.trim().to_string();
    };
    let mut host = p.host.clone();
    if let Some(rest) = host.strip_prefix("www.") {
        if rest.contains('.') {
            host = rest.to_string();
        }
    }
    let port = match (p.scheme.as_str(), p.port) {
        ("http", Some(80)) | ("https", Some(443)) => None,
        (_, port) => port,
    };
    let mut path = p.path.clone();
    if path.len() > 1 && path.ends_with('/') {
        path.pop();
    }
    let query = query_string(query_of(url), true);
    assemble(&p.scheme, &host, port, &path, &query, true)
}

fn accept(abs: &str, image: bool) -> Option<String> {
    let p = parse_http_url(abs).ok()?;
    if p.is_local {
        return None;
    }
    if image && p.scheme != "https" {
        return None;
    }
    let url = assemble(
        &p.scheme,
        &p.host,
        p.port,
        &p.path,
        &query_string(query_of(abs), false),
        false,
    );
    if url.len() > MAX_STORED {
        return None;
    }
    Some(url)
}

fn origin(p: &ParsedUrl) -> String {
    match p.port {
        Some(port) => format!("{}://{}:{port}", p.scheme, p.host),
        None => format!("{}://{}", p.scheme, p.host),
    }
}

fn assemble(
    scheme: &str,
    host: &str,
    port: Option<u16>,
    path: &str,
    query: &str,
    canonical: bool,
) -> String {
    let mut out = format!("{scheme}://{host}");
    if let Some(port) = port {
        out.push(':');
        out.push_str(&port.to_string());
    }
    if path != "/" {
        out.push_str(path);
    } else if !canonical {
        out.push('/');
    }
    if !query.is_empty() {
        out.push('?');
        out.push_str(query);
    }
    out
}

fn query_of(url: &str) -> &str {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let Some(q) = rest.find('?') else {
        return "";
    };
    let after = &rest[q + 1..];
    match after.find('#') {
        Some(h) => &after[..h],
        None => after,
    }
}

fn query_string(raw: &str, sort: bool) -> String {
    let mut pairs: Vec<(&str, &str)> = raw
        .split('&')
        .filter(|p| !p.is_empty())
        .filter_map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            if k.is_empty() || is_tracking(k) {
                None
            } else {
                Some((k, v))
            }
        })
        .collect();
    if sort {
        pairs.sort_by(|a, b| a.0.cmp(b.0).then(a.1.cmp(b.1)));
    }
    pairs
        .into_iter()
        .map(|(k, v)| {
            if v.is_empty() && !raw_had_eq(raw, k) {
                k.to_string()
            } else {
                format!("{k}={v}")
            }
        })
        .collect::<Vec<_>>()
        .join("&")
}

fn raw_had_eq(raw: &str, key: &str) -> bool {
    raw.split('&')
        .any(|p| p.starts_with(key) && p[key.len()..].starts_with('='))
}

fn is_tracking(key: &str) -> bool {
    let k = key.to_ascii_lowercase();
    k.starts_with("utm_") || TRACKING.iter().any(|n| *n == k)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn javascript_and_data_urls_are_dropped() {
        assert!(clean_link("javascript:alert(1)", "https://news.example/").is_none());
        assert!(clean_link("data:text/html,hi", "https://news.example/").is_none());
        assert!(clean_link("file:///tmp/x", "https://news.example/").is_none());
        assert!(clean_image("javascript:alert(1)", "https://news.example/").is_none());
    }

    #[test]
    fn tracking_params_are_stripped() {
        let url = clean_link(
            "https://news.example/story/1?utm_source=x&fbclid=abc&ocid=d&id=7",
            "https://news.example/",
        )
        .unwrap();
        assert_eq!(url, "https://news.example/story/1?id=7");
        assert!(!url.contains("utm_"));
        assert!(!url.contains("fbclid"));
    }

    #[test]
    fn ref_and_src_are_kept() {
        let url = clean_link(
            "https://news.example/story/1?ref=home&src=app&gclid=no",
            "https://news.example/",
        )
        .unwrap();
        assert!(url.contains("ref=home"));
        assert!(url.contains("src=app"));
        assert!(!url.contains("gclid"));
    }

    #[test]
    fn canonical_key_ignores_www_fragment_port_and_param_order() {
        let a = canonical_key("https://www.News.Example:443/Story/?b=2&utm_source=x&a=1#frag");
        let b = canonical_key("https://news.example/Story?a=1&b=2");
        assert_eq!(a, b);
        assert_eq!(a, "https://news.example/Story?a=1&b=2");
        assert_eq!(
            canonical_key("http://www.news.example:80/Story/"),
            "http://news.example/Story"
        );
    }

    #[test]
    fn relative_and_protocol_relative_resolve() {
        assert_eq!(
            clean_link("/story/2", "https://news.example/desk").unwrap(),
            "https://news.example/story/2"
        );
        assert_eq!(
            clean_link("//news.example/story/3", "http://other.example/").unwrap(),
            "https://news.example/story/3"
        );
        assert_eq!(
            clean_link("later", "https://news.example/a/b").unwrap(),
            "https://news.example/a/later"
        );
    }

    #[test]
    fn http_images_are_dropped() {
        assert!(clean_image("http://img.example/a.jpg", "https://news.example/").is_none());
        assert_eq!(
            clean_image("//img.example/a.jpg", "https://news.example/").unwrap(),
            "https://img.example/a.jpg"
        );
        assert!(
            clean_image("https://user:pw@img.example/a.jpg", "https://news.example/").is_none()
        );
    }

    #[test]
    fn a_link_over_2048_bytes_is_dropped() {
        let long = format!("https://news.example/{}", "a".repeat(2100));
        assert!(clean_link(&long, "https://news.example/").is_none());
    }
}
