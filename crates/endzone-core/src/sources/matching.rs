//! Tile ↔ game mapping: auto-match by the feed's broadcast field, channel number, or the
//! school names in the channel label, with manual mapping taking precedence. Per-tile stream
//! delay offsets live on [`Tile`].

use crate::model::{Game, GameId, Source, SourceKind, Tile, MAX_STREAM_DELAY_MS};
use std::collections::BTreeMap;

/// Lowercase alphanumerics only ("Ch 4.1" → "ch41").
fn norm(s: &str) -> String {
    s.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

/// Channel number in a label ("Ch 4.1" → "4.1").
fn channel_number(s: &str) -> Option<String> {
    let mut best: Option<String> = None;
    for tok in s.split(|c: char| !(c.is_ascii_digit() || c == '.')) {
        let tok = tok.trim_matches('.');
        if tok.chars().any(|c| c.is_ascii_digit()) {
            best = Some(tok.to_string());
        }
    }
    best
}

/// How strongly a source matches a game's broadcasts (0 = no match).
pub fn match_score(source: &Source, game: &Game) -> u8 {
    let hints: Vec<String> = source
        .broadcast_hint
        .iter()
        .cloned()
        .chain(std::iter::once(source.label.clone()))
        .chain(match &source.kind {
            SourceKind::Tuner { channel, name, .. } => vec![channel.clone(), name.clone()],
            _ => vec![],
        })
        .collect();
    let mut best = 0;
    for b in &game.broadcasts {
        let bn = norm(&b.name);
        if bn.is_empty() {
            continue;
        }
        for h in &hints {
            let hn = norm(h);
            if hn.is_empty() {
                continue;
            }
            if hn == bn {
                best = best.max(3);
            } else if hn.contains(&bn) || bn.contains(&hn) {
                best = best.max(2);
            } else if let (Some(a), Some(c)) = (channel_number(h), channel_number(&b.name)) {
                if a == c {
                    best = best.max(2);
                }
            }
        }
    }
    best.max(team_name_score(&hints, game))
}

/// School names and abbreviations in the channel label. Capped so a name hit
/// ranks with an exact broadcast match and a miss stays at 0.
fn team_name_score(hints: &[String], game: &Game) -> u8 {
    let mut score = 0u8;
    for team in [&game.home, &game.away] {
        let name = norm(&team.name);
        let abbr = team.abbr.to_ascii_lowercase();
        let mut name_hit = false;
        let mut abbr_hit = false;
        for h in hints {
            if name.len() >= 6 && norm(h).contains(&name) {
                name_hit = true;
            }
            if abbr.len() >= 3
                && h.split(|c: char| !c.is_ascii_alphanumeric())
                    .any(|t| t.eq_ignore_ascii_case(&abbr))
            {
                abbr_hit = true;
            }
        }
        if name_hit {
            score = score.saturating_add(2);
        }
        if abbr_hit {
            score = score.saturating_add(1);
        }
    }
    score.min(3)
}

/// Assign games to tiles: manual mappings win; otherwise each tile's source is matched to the
/// best live game by broadcast. Each game is auto-assigned to at most one tile.
pub fn assign_games(
    tiles: &mut [Tile],
    sources: &[Source],
    games: &[Game],
    manual: &BTreeMap<u8, GameId>,
) {
    let mut taken: Vec<GameId> = manual.values().cloned().collect();
    for t in tiles.iter_mut() {
        if let Some(g) = manual.get(&t.index) {
            t.game_id = Some(g.clone());
            t.matched_by = Some("manual".into());
        } else if t.matched_by.as_deref() == Some("manual") {
            t.game_id = None;
            t.matched_by = None;
        }
    }
    for t in tiles.iter_mut() {
        if manual.contains_key(&t.index) {
            continue;
        }
        let Some(src) = t
            .source_id
            .as_ref()
            .and_then(|id| sources.iter().find(|s| &s.id == id))
        else {
            continue;
        };
        let best = games
            .iter()
            .filter(|g| !taken.contains(&g.id))
            .map(|g| (match_score(src, g), g))
            .filter(|(s, _)| *s > 0)
            .max_by_key(|(s, g)| (*s, std::cmp::Reverse(g.id.clone())));
        if let Some((_, g)) = best {
            t.game_id = Some(g.id.clone());
            t.matched_by = Some("schedule".into());
            taken.push(g.id.clone());
        }
    }
}

impl Tile {
    /// Nudge the stream delay by `delta_ms` (UI −/+ buttons), clamped to 0..=10 min.
    pub fn nudge_delay(&mut self, delta_ms: i64) {
        let v = (self.delay_ms as i64 + delta_ms).clamp(0, MAX_STREAM_DELAY_MS as i64);
        self.delay_ms = v as u64;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::game;
    use crate::model::Broadcast;

    fn src(id: &str, label: &str, hint: Option<&str>) -> Source {
        Source {
            id: id.into(),
            label: label.into(),
            kind: SourceKind::StreamUrl {
                url: "https://stream.example.org/a.m3u8".into(),
                headers: vec![],
            },
            broadcast_hint: hint.map(Into::into),
            origin: "HLS stream URL".into(),
        }
    }

    fn g(id: &str, b: &str) -> Game {
        let mut g = game(id);
        g.broadcasts = vec![Broadcast { name: b.into() }];
        g
    }

    #[test]
    fn scores() {
        assert_eq!(
            match_score(&src("s", "x", Some("EZN 2")), &g("1", "EZN 2")),
            3
        );
        assert_eq!(
            match_score(&src("s", "Antenna tuner · Ch 4.1", None), &g("1", "Ch 4.1")),
            2
        );
        assert_eq!(
            match_score(&src("s", "Channel 4.1 HD", None), &g("1", "Ch 4.1")),
            2
        );
        assert_eq!(
            match_score(&src("s", "Example 3", None), &g("1", "Ch 7.1")),
            0
        );
    }

    #[test]
    fn matches_team_names_and_abbreviations_in_the_channel_label() {
        let named = game("g");
        assert_eq!(
            match_score(
                &src(
                    "s",
                    "Add-on channel · Coldwater Tech at Ironwood State",
                    Some("Coldwater Tech at Ironwood State"),
                ),
                &named,
            ),
            3
        );
        assert!(match_score(&src("s", "CWT at IWS", None), &named) >= 2);
        assert_eq!(match_score(&src("s", "Example 3", None), &named), 0);
    }

    #[test]
    fn manual_beats_auto_and_games_are_not_doubled() {
        let sources = vec![
            src("a", "Ch 4.1", None),
            src("b", "Ch 4.1 backup", None),
            src("c", "x", Some("EZN 2")),
        ];
        let games = vec![g("g1", "Ch 4.1"), g("g2", "EZN 2"), g("g3", "Ch 7.1")];
        let mut tiles: Vec<Tile> = (0..3)
            .map(|i| {
                let mut t = Tile::new(i);
                t.source_id = Some(["a", "b", "c"][i as usize].into());
                t
            })
            .collect();
        let mut manual = BTreeMap::new();
        manual.insert(2u8, "g3".to_string());
        assign_games(&mut tiles, &sources, &games, &manual);
        assert_eq!(tiles[0].game_id.as_deref(), Some("g1"));
        assert_eq!(tiles[0].matched_by.as_deref(), Some("schedule"));
        assert_eq!(tiles[1].game_id, None, "g1 already taken");
        assert_eq!(tiles[2].game_id.as_deref(), Some("g3"));
        assert_eq!(tiles[2].matched_by.as_deref(), Some("manual"));
    }

    #[test]
    fn delay_nudges_clamp() {
        let mut t = Tile::new(0);
        t.nudge_delay(-500);
        assert_eq!(t.delay_ms, 0);
        t.nudge_delay(6_500);
        assert_eq!(t.delay_ms, 6_500);
        t.nudge_delay(1_000_000);
        assert_eq!(t.delay_ms, MAX_STREAM_DELAY_MS);
    }
}
