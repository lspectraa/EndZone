//! Small, dependency-free parsers shared by adapters: game clocks, down-and-distance text,
//! ISO-8601 timestamps and play-type strings.

use crate::model::{Millis, Play, PlayType, Side, Sport};

/// "02:11" / "2:11" / "0:07" → seconds. Returns `None` for unparseable input.
pub fn parse_clock(s: &str) -> Option<u32> {
    let s = s.trim();
    let (m, sec) = s.split_once(':')?;
    let m: u32 = m.trim().parse().ok()?;
    // A clock longer than a day is not a period clock.
    if m > 24 * 60 {
        return None;
    }
    // Allow fractional seconds ("0:07.4").
    let sec: f32 = sec.trim().parse().ok()?;
    if !(0.0..60.0).contains(&sec) {
        return None;
    }
    m.checked_mul(60)?.checked_add(sec as u32)
}

/// Parsed down-and-distance text such as "1st & Goal at IWS 4" or "3rd & 4 at 50".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DownDistance {
    pub down: u8,
    pub distance: Option<u8>,
    pub goal_to_go: bool,
    pub yards_to_goal: Option<u8>,
}

/// Parse "1st & Goal at IWS 4". `offense_abbr` is the abbreviation of the team with the ball;
/// when the spot names that team the ball is in its own territory.
pub fn parse_down_distance(text: &str, offense_abbr: Option<&str>) -> Option<DownDistance> {
    let text = text.trim();
    let (dd, spot) = match text.split_once(" at ") {
        Some((a, b)) => (a.trim(), Some(b.trim())),
        None => (text, None),
    };
    let (down_s, dist_s) = dd.split_once('&')?;
    let down_s = down_s.trim();
    let down: u8 = down_s
        .trim_end_matches(|c: char| c.is_ascii_alphabetic())
        .parse()
        .ok()?;
    if !(1..=4).contains(&down) {
        return None;
    }
    let dist_s = dist_s.trim();
    let (distance, goal_to_go) = if dist_s.eq_ignore_ascii_case("goal") {
        (None, true)
    } else {
        (dist_s.parse::<u8>().ok(), false)
    };
    let yards_to_goal = spot.and_then(|s| spot_to_yards_to_goal(s, offense_abbr));
    Some(DownDistance {
        down,
        distance,
        goal_to_go,
        yards_to_goal,
    })
}

/// "IWS 4" → yards to goal for the offense; "50" → 50.
pub fn spot_to_yards_to_goal(spot: &str, offense_abbr: Option<&str>) -> Option<u8> {
    let spot = spot.trim();
    let mut parts = spot.rsplitn(2, ' ');
    let yard: u8 = parts.next()?.trim().parse().ok()?;
    if yard == 0 || yard > 50 {
        return None;
    }
    match parts.next().map(str::trim) {
        None | Some("") => Some(yard), // midfield / unlabeled
        Some(team) => {
            let own = offense_abbr.is_some_and(|o| o.eq_ignore_ascii_case(team));
            Some(if own { 100 - yard } else { yard })
        }
    }
}

/// Map a feed's play-type label to [`PlayType`]. Works for ESPN's play-type labels.
pub fn classify_play_type(label: &str) -> PlayType {
    let l = label.to_ascii_lowercase();
    let has = |s: &str| l.contains(s);
    if has("touchdown") {
        PlayType::Touchdown
    } else if has("extra point") || has("pat") && !has("pattern") {
        PlayType::ExtraPoint
    } else if has("two point") || has("two-point") || has("2pt") {
        PlayType::TwoPoint
    } else if has("field goal good") || l == "field goal" {
        PlayType::FieldGoalGood
    } else if has("field goal") || has("missed fg") || has("blocked fg") {
        PlayType::FieldGoalMissed
    } else if has("safety") {
        PlayType::Safety
    } else if has("kickoff") {
        PlayType::Kickoff
    } else if has("punt") {
        PlayType::Punt
    } else if has("interception") || has("fumble recovery (opponent)") || has("fumble lost") {
        PlayType::Turnover
    } else if has("sack") {
        PlayType::Sack
    } else if has("pass") {
        PlayType::Pass
    } else if has("rush") || has("run") {
        PlayType::Rush
    } else if has("penalty") {
        PlayType::Penalty
    } else if has("timeout") {
        PlayType::Timeout
    } else if has("end of half") || has("halftime") {
        PlayType::EndHalf
    } else if has("end of game") || has("final") {
        PlayType::EndGame
    } else if has("end period") || has("end of") {
        PlayType::EndPeriod
    } else {
        PlayType::Other
    }
}

/// Sort plays and mark `change_of_possession` from offense changes between consecutive snaps,
/// plus type-based changes (punts, turnovers) for the latest play.
pub fn finalize_plays(plays: &mut [Play]) {
    plays.sort_by_key(|p| p.seq);
    let n = plays.len();
    for i in 0..n {
        let by_type = matches!(plays[i].play_type, PlayType::Punt | PlayType::Turnover);
        let next_off = plays[i + 1..]
            .iter()
            .find(|p| p.play_type.is_snap() && p.offense.is_some())
            .and_then(|p| p.offense);
        let by_next = match (plays[i].offense, next_off) {
            (Some(a), Some(b)) => a != b,
            _ => false,
        };
        plays[i].change_of_possession = plays[i].change_of_possession || by_type || by_next;
    }
}

/// Side whose team id/name matches `team`, given the home and away identifiers.
pub fn side_of(team: &str, home: &[&str], away: &[&str]) -> Option<Side> {
    if team.is_empty() {
        return None;
    }
    if home
        .iter()
        .any(|h| !h.is_empty() && h.eq_ignore_ascii_case(team))
    {
        Some(Side::Home)
    } else if away
        .iter()
        .any(|a| !a.is_empty() && a.eq_ignore_ascii_case(team))
    {
        Some(Side::Away)
    } else {
        None
    }
}

/// Parse an ISO-8601 UTC timestamp into Unix milliseconds.
///
/// Accepts seconds (`2026-11-14T21:03:22Z`), a fractional second, a numeric offset, no zone, and
/// the scoreboard form that omits seconds (`2026-11-14T21:03Z`). Offsets other than UTC are applied.
pub fn parse_iso8601_ms(s: &str) -> Option<Millis> {
    let s = s.trim();
    // "1970-01-01T00:00Z" is 16 characters. Seconds, when present, start at index 16.
    if s.len() < 16 {
        return None;
    }
    let b = s.as_bytes();
    let num = |a: usize, z: usize| -> Option<i64> { s.get(a..z)?.parse().ok() };
    if b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') || b.get(13) != Some(&b':')
    {
        return None;
    }
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, mi) = (num(11, 13)?, num(14, 16)?);
    let (se, mut rest) = if b.get(16) == Some(&b':') {
        if s.len() < 19 {
            return None;
        }
        (num(17, 19)?, &s[19..])
    } else {
        (0, &s[16..])
    };
    let mut ms: i64 = 0;
    if let Some(r) = rest.strip_prefix('.') {
        let digits: String = r.chars().take_while(|c| c.is_ascii_digit()).collect();
        let frac = format!("{:0<3}", &digits[..digits.len().min(3)]);
        ms = frac.parse().ok()?;
        rest = &r[digits.len()..];
    }
    let offset_min: i64 = match rest {
        "" | "Z" | "z" => 0,
        r if r.len() == 6 && (r.starts_with('+') || r.starts_with('-')) => {
            let sign = if r.starts_with('-') { -1 } else { 1 };
            let oh: i64 = r.get(1..3)?.parse().ok()?;
            let om: i64 = r.get(4..6)?.parse().ok()?;
            sign * (oh * 60 + om)
        }
        _ => return None,
    };
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    let secs = days * 86_400 + h * 3600 + mi * 60 + se - offset_min * 60;
    if secs < 0 {
        return None;
    }
    Some((secs * 1000 + ms) as Millis)
}

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// An https logo from a data feed. Anything else (http, a local host or intranet name,
/// credentials, an IP literal that isn't a public address) is dropped. The picture caches check
/// every URL and redirect hop with this, so it is also their guard for literal addresses, which
/// never reach the public-address resolver.
pub fn https_logo(raw: Option<&str>) -> Option<String> {
    use crate::sources::url::{host_is_intranet, ip_literal_is_public, parse_http_url};
    let raw = raw?.trim();
    let parsed = parse_http_url(raw).ok()?;
    if parsed.scheme != "https"
        || parsed.is_local
        || host_is_intranet(&parsed.host)
        || ip_literal_is_public(&parsed.host) == Some(false)
    {
        return None;
    }
    Some(parsed.url)
}

/// `#rrggbb` from a feed colour (`112233` or `#112233`). Anything else is a placeholder.
pub fn team_color(raw: Option<&str>, id: &str) -> String {
    let Some(c) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return placeholder_color(id);
    };
    let hex = c.trim_start_matches('#');
    if hex.len() == 6 && hex.chars().all(|ch| ch.is_ascii_hexdigit()) {
        format!("#{}", hex.to_ascii_lowercase())
    } else {
        placeholder_color(id)
    }
}

/// Placeholder team colour from an id (used when a feed has no colours).
pub fn placeholder_color(id: &str) -> String {
    const PALETTE: [&str; 12] = [
        "#3f7fe0", "#e0a43f", "#36b3a8", "#c9473f", "#8a6fe0", "#e07a3f", "#d6c13c", "#4f9a55",
        "#e05a7a", "#5aa0e0", "#9fb84a", "#c06ad6",
    ];
    let h = id.bytes().fold(2166136261u32, |h, b| {
        (h ^ u32::from(b)).wrapping_mul(16777619)
    });
    PALETTE[(h as usize) % PALETTE.len()].to_string()
}

/// Derive a short abbreviation from a display name when the feed lacks one
/// ("Coldwater Tech" → "CT", "Lakeshire" → "LAK").
pub fn derive_abbr(name: &str) -> String {
    let words: Vec<&str> = name.split_whitespace().collect();
    if words.len() >= 2 {
        words
            .iter()
            .filter_map(|w| w.chars().next())
            .filter(|c| c.is_alphanumeric())
            .take(4)
            .collect::<String>()
            .to_uppercase()
    } else {
        name.chars().take(3).collect::<String>().to_uppercase()
    }
}

/// Basketball play types that stop play, as ESPN writes them once spaces are gone and it is all
/// lower case ("OfficialTVTimeOut", "Full Timeout", "Free Throw - 1 of 2"). From the plays of
/// twelve games on 2026-12-28. A made basket is not here: the score says that.
const BASKETBALL_STOPS: [&str; 14] = [
    "timeout",
    "foul",
    "substitution",
    "freethrow",
    "endperiod",
    "endgame",
    "review",
    "challenge",
    "deadball",
    "outofbounds",
    "traveling",
    "shotclock",
    "technical",
    "kickedball",
];

/// Hockey play types with the puck in play, from the plays of fourteen games on 2026-12-27 and 28.
/// Everything else in them is a whistle: a stoppage, a goal, a penalty by its name, a period's end.
const HOCKEY_IN_PLAY: [&str; 8] = [
    "faceoff",
    "shot",
    "missed",
    "blocked",
    "hit",
    "giveaway",
    "takeaway",
    "periodstart",
];

/// Whether a board's last play, by its type, stopped play (ez-058). `None` for a sport whose board
/// says it another way (football's down, baseball's count) or not at all.
pub fn play_stopped(sport: Sport, kind: &str) -> Option<bool> {
    let kind: String = kind
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if kind.is_empty() {
        return None;
    }
    match sport {
        Sport::Basketball | Sport::CollegeBasketball => {
            Some(BASKETBALL_STOPS.iter().any(|stop| kind.contains(stop)))
        }
        Sport::Hockey => Some(!HOCKEY_IN_PLAY.contains(&kind.as_str())),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clocks() {
        assert_eq!(parse_clock("02:11"), Some(131));
        assert_eq!(parse_clock("2:11"), Some(131));
        assert_eq!(parse_clock("15:00"), Some(900));
        assert_eq!(parse_clock("0:07.4"), Some(7));
        assert_eq!(parse_clock("nope"), None);
        assert_eq!(parse_clock("1:75"), None);
    }

    #[test]
    fn down_distance_goal_in_opponent_territory() {
        let dd = parse_down_distance("1st & Goal at IWS 4", Some("CWT")).unwrap();
        assert_eq!(dd.down, 1);
        assert!(dd.goal_to_go);
        assert_eq!(dd.distance, None);
        assert_eq!(dd.yards_to_goal, Some(4));
    }

    #[test]
    fn down_distance_own_territory_and_midfield() {
        let own = parse_down_distance("2nd & 7 at GBU 38", Some("GBU")).unwrap();
        assert_eq!(own.yards_to_goal, Some(62));
        assert_eq!(own.distance, Some(7));
        let mid = parse_down_distance("3rd & 4 at 50", None).unwrap();
        assert_eq!(mid.yards_to_goal, Some(50));
        assert!(parse_down_distance("Kickoff", None).is_none());
        assert!(parse_down_distance("7th & 2 at 50", None).is_none());
    }

    #[test]
    fn play_types() {
        use PlayType::*;
        for (s, t) in [
            ("Rush", Rush),
            ("Pass Reception", Pass),
            ("Pass Incompletion", Pass),
            ("Sack", Sack),
            ("Kickoff", Kickoff),
            ("Punt", Punt),
            ("Field Goal Good", FieldGoalGood),
            ("Field Goal Missed", FieldGoalMissed),
            ("Passing Touchdown", Touchdown),
            ("Interception Return Touchdown", Touchdown),
            ("Pass Interception Return", Turnover),
            ("Fumble Recovery (Opponent)", Turnover),
            ("Extra Point Good", ExtraPoint),
            ("Two Point Pass", TwoPoint),
            ("Safety", Safety),
            ("Penalty", Penalty),
            ("Timeout", Timeout),
            ("End Period", EndPeriod),
            ("End of Half", EndHalf),
            ("End of Game", EndGame),
            ("Something Odd", Other),
        ] {
            assert_eq!(classify_play_type(s), t, "{s}");
        }
    }

    #[test]
    fn iso_timestamps() {
        assert_eq!(parse_iso8601_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_iso8601_ms("1970-01-01T00:00:01.5Z"), Some(1500));
        // 2026-11-14T21:03:22Z
        let t = parse_iso8601_ms("2026-11-14T21:03:22.000Z").unwrap();
        assert_eq!(t, 1_794_690_202_000);
        assert_eq!(parse_iso8601_ms("2026-11-14T14:03:22-07:00"), Some(t));
        assert_eq!(parse_iso8601_ms("2026-11-14T21:03:22"), Some(t));
        // The scoreboard writes the minute and a trailing Z, with no seconds.
        assert_eq!(
            parse_iso8601_ms("2026-11-14T21:03Z"),
            parse_iso8601_ms("2026-11-14T21:03:00Z")
        );
        assert_eq!(
            parse_iso8601_ms("2026-11-14T14:03-07:00"),
            parse_iso8601_ms("2026-11-14T21:03:00Z")
        );
        assert_eq!(
            parse_iso8601_ms("2026-11-14T21:03"),
            parse_iso8601_ms("2026-11-14T21:03:00Z")
        );
        assert_eq!(parse_iso8601_ms("garbage"), None);
    }

    #[test]
    fn possession_changes_marked() {
        let mk = |seq, t, off| Play {
            id: format!("p{seq}"),
            game_id: "g".into(),
            seq,
            period: 1,
            clock_secs: 800,
            play_type: t,
            offense: Some(off),
            down: None,
            distance: None,
            yards_to_goal: None,
            home_score: 0,
            away_score: 0,
            text: String::new(),
            wallclock: None,
            change_of_possession: false,
        };
        let mut plays = vec![
            mk(2, PlayType::Rush, Side::Away),
            mk(1, PlayType::Pass, Side::Home),
            mk(3, PlayType::Punt, Side::Away),
        ];
        finalize_plays(&mut plays);
        assert_eq!(plays[0].seq, 1);
        assert!(plays[0].change_of_possession);
        assert!(!plays[1].change_of_possession);
        assert!(plays[2].change_of_possession);
    }

    #[test]
    fn https_logo_refuses_non_public_ip_literals() {
        // 2026-12-11 audit E1: the picture client connects to a literal address without asking
        // its resolver, so this check is the only one such a URL meets.
        for url in [
            "https://127.0.0.1/a.png",
            "https://10.0.0.5/a.png",
            "https://192.168.1.1/a.png",
            "https://169.254.169.254/latest/meta-data",
            "https://100.64.0.1/a.png",
            "https://100.100.100.100:8443/x.png",
            "https://198.18.0.1/a.png",
            "https://192.0.0.8/a.png",
            "https://224.0.0.1/a.png",
            "https://240.0.0.1/a.png",
            "https://255.255.255.255/a.png",
            "https://[::1]/a.png",
            "https://[fd00:ec2::254]/a.png",
            "https://[fe80::1]/a.png",
            "https://[64:ff9b::a00:5]/a.png",
            "https://[fec0::1]/a.png",
            "https://[ff02::1]/a.png",
            "https://[::ffff:10.0.0.1]/a.png",
            "https://[::ffff:100.64.0.1]/a.png",
            "https://[::10.0.0.1]/a.png",
            "https://[2002:a00:1::1]/a.png",
            "https://[2001:db8::1]/a.png",
        ] {
            assert_eq!(https_logo(Some(url)), None, "{url}");
        }
        for url in [
            "https://93.184.216.34/a.png",
            "https://[2001:4860::8888]/a.png",
            "https://8.8.8.8:8443/a.png",
            "https://cdn.example.org/a.png",
        ] {
            assert_eq!(https_logo(Some(url)).as_deref(), Some(url), "{url}");
        }
    }

    #[test]
    fn a_whistle_is_told_from_play_by_the_last_plays_type() {
        // As the boards and summaries of 2026-12-27 to 29 wrote them.
        for (sport, stopped, on) in [
            (
                Sport::CollegeBasketball,
                &[
                    "OfficialTVTimeOut",
                    "ShortTimeOut",
                    "PersonalFoul",
                    "Substitution",
                    "MadeFreeThrow",
                    "Dead Ball Rebound",
                    "End Period",
                    "Coach's Challenge (Stands)",
                ][..],
                &["JumpShot", "Defensive Rebound", "Steal", "LayUpShot"][..],
            ),
            (
                Sport::Basketball,
                &[
                    "Full Timeout",
                    "Shooting Foul",
                    "Free Throw - 1 of 2",
                    "Out of Bounds - Lost Ball Turnover",
                    "Shot Clock Turnover",
                    "Ref-Initiated Review (Stands)",
                ][..],
                &["Bad Pass\nTurnover", "Offensive Rebound", "Tip Dunk Shot"][..],
            ),
            (
                Sport::Hockey,
                &["Stoppage", "Goal", "Tripping", "Period End"][..],
                &[
                    "Face Off",
                    "Shot",
                    "Missed",
                    "Blocked",
                    "Hit",
                    "Period Start",
                ][..],
            ),
        ] {
            for kind in stopped {
                assert_eq!(play_stopped(sport, kind), Some(true), "{sport:?} {kind}");
            }
            for kind in on {
                assert_eq!(play_stopped(sport, kind), Some(false), "{sport:?} {kind}");
            }
            assert_eq!(play_stopped(sport, " "), None);
        }
        assert_eq!(play_stopped(Sport::ProFootball, "Timeout"), None);
        assert_eq!(play_stopped(Sport::Soccer, "Goal"), None);
    }

    #[test]
    fn abbreviations_and_colors() {
        assert_eq!(derive_abbr("Coldwater Tech"), "CT");
        assert_eq!(derive_abbr("Lakeshire"), "LAK");
        assert_eq!(placeholder_color("x"), placeholder_color("x"));
        assert!(placeholder_color("x").starts_with('#'));
    }
}
