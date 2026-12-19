//! Feed dates. RFC 2822 and RFC 3339, with the clock injected. No system clock.
//!
//! A date before 2000-01-01 or more than 48 hours ahead of `now` is not trusted:
//! the caller keeps `first_seen` and marks `at_from_feed` false.

use crate::model::Millis;

const MIN_MS: i64 = 946_684_800_000; // 2000-01-01T00:00:00Z
const FUTURE_SLACK_MS: i64 = 48 * 60 * 60 * 1000;

/// `Some((millis, true))` when the feed date is usable. `None` when the caller
/// should keep `first_seen` and set `at_from_feed` false.
pub fn resolve(raw: &str, now: Millis) -> Option<Millis> {
    let ms = parse_rfc3339(raw).or_else(|| parse_rfc2822(raw))?;
    let now = i64::try_from(now).unwrap_or(i64::MAX);
    if ms < MIN_MS || ms > now + FUTURE_SLACK_MS {
        return None;
    }
    Some(ms as Millis)
}

pub fn parse_rfc3339(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    let y = s.get(0..4)?.parse::<i32>().ok()?;
    if s.as_bytes().get(4) != Some(&b'-') || s.as_bytes().get(7) != Some(&b'-') {
        return None;
    }
    let m = s.get(5..7)?.parse::<u32>().ok()?;
    let d = s.get(8..10)?.parse::<u32>().ok()?;
    if s.len() == 10 {
        return civil_to_ms(y, m, d, 0, 0, 0, 0);
    }
    let sep = s.as_bytes().get(10)?;
    if *sep != b'T' && *sep != b't' && *sep != b' ' {
        return None;
    }
    let rest = &s[11..];
    let (hh, mm, ss, frac_end) = parse_hms(rest)?;
    let zone = rest.get(frac_end..)?.trim();
    let offset_min = parse_3339_zone(zone)?;
    civil_to_ms(y, m, d, hh, mm, ss, offset_min)
}

pub fn parse_rfc2822(raw: &str) -> Option<i64> {
    let mut parts: Vec<&str> = raw.split_whitespace().collect();
    if parts.is_empty() {
        return None;
    }
    if parts[0].ends_with(',') {
        parts.remove(0);
    }
    if parts.len() < 5 {
        return None;
    }
    let day: u32 = parts[0].parse().ok()?;
    let month = month_num(parts[1])?;
    let year = expand_year(parts[2].parse().ok()?)?;
    let (hh, mm, ss, _) = parse_hms(parts[3])?;
    let offset = parse_2822_zone(parts[4])?;
    civil_to_ms(year, month, day, hh, mm, ss, offset)
}

fn expand_year(y: i32) -> Option<i32> {
    if !(0..10_000).contains(&y) {
        return None;
    }
    Some(if y < 100 {
        if y >= 70 {
            1900 + y
        } else {
            2000 + y
        }
    } else {
        y
    })
}

fn parse_hms(s: &str) -> Option<(u32, u32, u32, usize)> {
    let hh: u32 = s.get(0..2)?.parse().ok()?;
    if s.as_bytes().get(2) != Some(&b':') {
        return None;
    }
    let mm: u32 = s.get(3..5)?.parse().ok()?;
    if hh > 23 || mm > 59 {
        return None;
    }
    if s.as_bytes().get(5) == Some(&b':') {
        let ss: u32 = s.get(6..8)?.parse().ok()?;
        if ss > 60 {
            return None;
        }
        let mut end = 8;
        if s.as_bytes().get(8) == Some(&b'.') {
            end = 9;
            while s.as_bytes().get(end).is_some_and(|b| b.is_ascii_digit()) {
                end += 1;
            }
        }
        return Some((hh, mm, ss, end));
    }
    Some((hh, mm, 0, 5))
}

fn parse_3339_zone(zone: &str) -> Option<i32> {
    if zone.eq_ignore_ascii_case("z") || zone.is_empty() {
        return Some(0);
    }
    let b = zone.as_bytes();
    let sign = match b.first() {
        Some(b'+') => 1,
        Some(b'-') => -1,
        _ => return None,
    };
    let hh: i32 = zone.get(1..3)?.parse().ok()?;
    let mm: i32 = if b.get(3) == Some(&b':') {
        zone.get(4..6)?.parse().ok()?
    } else if zone.len() >= 5 {
        zone.get(3..5)?.parse().ok()?
    } else {
        0
    };
    if !(0..24).contains(&hh) || !(0..60).contains(&mm) {
        return None;
    }
    Some(sign * (hh * 60 + mm))
}

fn parse_2822_zone(zone: &str) -> Option<i32> {
    let z = zone.trim_matches(|c| c == '(' || c == ')');
    let named = match z.to_ascii_uppercase().as_str() {
        "GMT" | "UT" | "UTC" | "Z" => Some(0),
        "EST" => Some(-5 * 60),
        "EDT" => Some(-4 * 60),
        "CST" => Some(-6 * 60),
        "CDT" => Some(-5 * 60),
        "MST" => Some(-7 * 60),
        "MDT" => Some(-6 * 60),
        "PST" => Some(-8 * 60),
        "PDT" => Some(-7 * 60),
        _ => None,
    };
    if let Some(n) = named {
        return Some(n);
    }
    if z.len() == 1 && z.as_bytes()[0].is_ascii_alphabetic() {
        return Some(0);
    }
    parse_3339_zone(z).or_else(|| {
        let b = z.as_bytes();
        if b.len() == 5 && (b[0] == b'+' || b[0] == b'-') {
            parse_3339_zone(z)
        } else {
            None
        }
    })
}

fn month_num(name: &str) -> Option<u32> {
    Some(match name.get(0..3)?.to_ascii_lowercase().as_str() {
        "jan" => 1,
        "feb" => 2,
        "mar" => 3,
        "apr" => 4,
        "may" => 5,
        "jun" => 6,
        "jul" => 7,
        "aug" => 8,
        "sep" => 9,
        "oct" => 10,
        "nov" => 11,
        "dec" => 12,
        _ => return None,
    })
}

fn civil_to_ms(y: i32, m: u32, d: u32, hh: u32, mm: u32, ss: u32, offset_min: i32) -> Option<i64> {
    if !(1..=12).contains(&m) || d == 0 || d > days_in_month(y, m) {
        return None;
    }
    let days = days_from_civil(y, m as i32, d as i32);
    let local = days * 86_400 + hh as i64 * 3600 + mm as i64 * 60 + ss as i64;
    Some((local - offset_min as i64 * 60) * 1000)
}

fn days_in_month(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

fn is_leap(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

/// Howard Hinnant days-from-civil. Returns days since 1970-01-01.
fn days_from_civil(mut y: i32, m: i32, d: i32) -> i64 {
    y -= i32::from(m <= 2);
    let era = y.div_euclid(400);
    let yoe = (y - era * 400) as u32;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) as u32 + 2) / 5 + d as u32 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era as i64 * 146_097 + doe as i64 - 719_468
}

fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = (z - era * 146_097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y as i32, m, d)
}

pub fn format_rfc3339(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    let hh = sod / 3600;
    let mm = (sod % 3600) / 60;
    let ss = sod % 60;
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_is_zero() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(parse_rfc3339("1970-01-01T00:00:00Z"), Some(0));
    }

    #[test]
    fn rfc3339_table() {
        let rows = [
            ("2026-12-11T15:04:05Z", "2026-12-11T15:04:05Z"),
            ("2026-12-11T15:04:05.250Z", "2026-12-11T15:04:05Z"),
            ("2026-12-11T10:04:05-05:00", "2026-12-11T15:04:05Z"),
            ("2026-12-11T16:04:05+01:00", "2026-12-11T15:04:05Z"),
            ("2026-12-11", "2026-12-11T00:00:00Z"),
            ("2024-02-29T00:00:00Z", "2024-02-29T00:00:00Z"),
            ("2026-12-11t15:04:05z", "2026-12-11T15:04:05Z"),
        ];
        for (input, expect) in rows {
            let ms = parse_rfc3339(input).unwrap_or_else(|| panic!("{input}"));
            assert_eq!(format_rfc3339(ms), expect, "{input}");
        }
        assert!(parse_rfc3339("2026-02-29T00:00:00Z").is_none());
        assert!(parse_rfc3339("not a date").is_none());
    }

    #[test]
    fn rfc2822_table() {
        let expect = parse_rfc3339("2026-12-11T15:04:05Z").unwrap();
        let rows = [
            "Fri, 11 Dec 2026 15:04:05 GMT",
            "Fri, 11 Dec 2026 15:04:05 UT",
            "Fri, 11 Dec 2026 15:04:05 UTC",
            "Fri, 11 Dec 2026 15:04:05 Z",
            "11 Dec 2026 15:04:05 GMT",
            "11 Dec 2026 10:04:05 EST",
            "11 Dec 2026 11:04:05 EDT",
            "11 Dec 2026 09:04:05 CST",
            "11 Dec 2026 10:04:05 CDT",
            "11 Dec 2026 08:04:05 MST",
            "11 Dec 2026 09:04:05 MDT",
            "11 Dec 2026 07:04:05 PST",
            "11 Dec 2026 08:04:05 PDT",
            "11 Dec 2026 15:04:05 +0000",
            "11 Dec 2026 10:04:05 -0500",
            "11 Dec 2026 16:04:05 +0100",
            "11 Dec 26 15:04:05 GMT",
            "11 Dec 2026 15:04:05 A",
            "11 Dec 2026 15:04:05 M",
            "Fri, 11 Dec 2026 15:04:05 +0000",
            "11 December 2026 15:04:05 GMT",
            "11 dec 2026 15:04:05 gmt",
            "11 Dec 2026 15:04:05.9 GMT",
            "  11 Dec 2026 15:04:05 GMT  ",
            "Fri, 11 Dec 2026 15:04:05 GMT (UTC)",
            "11 Dec 70 15:04:05 GMT",
            "11 Dec 69 15:04:05 GMT",
            "11 Dec 2026 00:00:00 GMT",
            "11 Dec 2026 23:59:59 GMT",
            "01 Jan 2026 00:00:00 GMT",
            "28 Feb 2026 12:00:00 GMT",
            "29 Feb 2024 00:00:00 GMT",
            "31 Jan 2026 00:00:00 GMT",
            "30 Apr 2026 00:00:00 GMT",
            "11 Dec 2026 15:04:05 -0000",
            "11 Dec 2026 15:04:05 +0000",
            "11 Dec 2026 14:04:05 -0100",
            "11 Dec 2026 15:04:05 +0000",
            "11 Dec 2026 15:04:05 J",
            "11 Dec 2026 15:04:05 UT",
            "Thu, 11 Dec 2026 15:04:05 GMT",
        ];
        assert!(rows.len() >= 40, "the table needs about 40 rows");
        for row in rows {
            let ms = parse_rfc2822(row).unwrap_or_else(|| panic!("failed: {row}"));
            if row.contains("70") {
                assert_eq!(format_rfc3339(ms), "1970-12-11T15:04:05Z");
            } else if row.contains("69") {
                assert_eq!(format_rfc3339(ms), "2069-12-11T15:04:05Z");
            } else if row.contains("00:00:00") && row.contains("11 Dec") {
                assert_eq!(format_rfc3339(ms), "2026-12-11T00:00:00Z");
            } else if row.contains("23:59:59") {
                assert_eq!(format_rfc3339(ms), "2026-12-11T23:59:59Z");
            } else if row.contains("01 Jan") {
                assert_eq!(format_rfc3339(ms), "2026-01-01T00:00:00Z");
            } else if row.contains("28 Feb") {
                assert_eq!(format_rfc3339(ms), "2026-02-28T12:00:00Z");
            } else if row.contains("29 Feb") {
                assert_eq!(format_rfc3339(ms), "2024-02-29T00:00:00Z");
            } else if row.contains("31 Jan") {
                assert_eq!(format_rfc3339(ms), "2026-01-31T00:00:00Z");
            } else if row.contains("30 Apr") {
                assert_eq!(format_rfc3339(ms), "2026-04-30T00:00:00Z");
            } else {
                assert_eq!(ms, expect, "{row} -> {}", format_rfc3339(ms));
            }
        }
        assert_eq!(
            parse_rfc2822("11 Dec 2026 15:04 GMT"),
            parse_rfc3339("2026-12-11T15:04:00Z")
        );
        assert!(parse_rfc2822("32 Dec 2026 00:00:00 GMT").is_none());
        assert!(parse_rfc2822("not a date").is_none());
    }

    #[test]
    fn future_and_ancient_dates_fall_back() {
        let now = parse_rfc3339("2026-12-11T12:00:00Z").unwrap() as Millis;
        assert!(resolve("11 Dec 1990 00:00:00 GMT", now).is_none());
        assert!(resolve("1999-12-31T23:59:59Z", now).is_none());
        assert!(resolve("2026-12-14T12:00:01Z", now).is_none());
        assert_eq!(
            resolve("2026-12-13T12:00:00Z", now),
            Some(parse_rfc3339("2026-12-13T12:00:00Z").unwrap() as Millis)
        );
        assert_eq!(
            resolve("11 Dec 2026 10:00:00 EST", now).map(|m| m as i64),
            parse_rfc3339("2026-12-11T15:00:00Z")
        );
    }

    #[test]
    fn formatted_dates_round_trip() {
        let mut state = 0xdecaf_u64;
        for _ in 0..400 {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
            let day = (state % 20_000) as i64;
            let sod = ((state >> 17) % 86_400) as i64;
            let ms = day * 86_400_000 + sod * 1000;
            let text = format_rfc3339(ms);
            assert_eq!(parse_rfc3339(&text), Some(ms), "{text}");
        }
    }
}
