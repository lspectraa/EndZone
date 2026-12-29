//! The end-of-day summary (ez-065): the biggest swings, the upsets and the favorites' results, once
//! the last game of the timeline's day is over.
//!
//! It is made from what the [`DayLog`](super::DayLog) saw go by, so a swing is one the app watched.
//! A final from before the app was opened can still be an upset or a favorite's result.
//!
//! The numbers and names are here, the sentences are the page's (`src/lib/daySummary.ts`).

use super::{clock_of, on, SAME_PLAY_MS};
use crate::data::slate::Slate;
use crate::director::caption::clock;
use crate::director::inputs::{self, WpSource};
use crate::director::DirectorConfig;
use crate::fight::{Bout, BoutPhase, BoutResult, Fighter, Method, ROUND_SECS};
use crate::model::{Game, GameId, GameStatus, Millis, Side, Sport, Team};
use crate::ranking::feed::{team_key, Shown};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// A win from at most this chance, while behind, is a swing. Close to ten points down at halftime in
/// football, or a goal down with ten minutes left in hockey.
const SWING_MAX_WP: f32 = 0.15;

/// It is a short summary.
const MAX_SWINGS: usize = 3;
const MAX_UPSETS: usize = 3;
const MAX_FAVORITES: usize = 6;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaySummary {
    /// When the day's last game started: a time on that day, to name it with.
    pub at: Millis,
    /// The games that went final.
    pub finals: usize,
    /// Biggest first.
    pub swings: Vec<DayResult>,
    /// Least likely first.
    pub upsets: Vec<DayResult>,
    /// In the order the user has their favorites.
    pub favorites: Vec<DayResult>,
}

/// A game that is over, or one bout of a card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayResult {
    pub game_id: GameId,
    pub sport: Sport,
    /// The winner is first. Without one, the away side is.
    pub sides: [ResultSide; 2],
    /// False for a draw, and for a bout that nobody won.
    pub won: bool,
    /// Where the winner stood at its lowest. Only on a swing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub low: Option<LowPoint>,
    /// The winner's chance before the game, in percent. Only on an upset, when the feed has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pregame_pct: Option<u8>,
    /// How a bout ended: "by submission · R1 3:07".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub how: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultSide {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rank: Option<u8>,
    /// A fighter has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub score: Option<u16>,
    /// The user starred it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub favorite: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LowPoint {
    /// Points behind.
    pub down: u16,
    /// "Q4 0:48".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock: Option<String>,
    /// The chance to win, in percent, when it is the feed's. An estimate is never shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub win_pct: Option<u8>,
}

/// What the summary needs of one game, kept while its boards go by.
#[derive(Debug, Clone, Default)]
pub(super) struct Course {
    /// The least chance a side had while it was behind: away, home.
    low: [Option<(f32, LowPoint)>; 2],
    /// The board it ended on. The slate drops a final after some hours.
    over: Option<Arc<Game>>,
}

impl Course {
    /// The board on screen now.
    pub(super) fn see(&mut self, slate: &Slate, s: &Shown<'_>, cfg: &DirectorConfig) {
        let g = s.game;
        if s.status == GameStatus::Final {
            self.over = Some(g.clone());
            return;
        }
        self.over = None;
        let Some(behind) = leader(g).map(Side::other) else {
            return;
        };
        let Some((home, source)) = home_wp(slate, s, cfg) else {
            return;
        };
        let wp = match behind {
            Side::Home => home,
            Side::Away => 1.0 - home,
        };
        let low = &mut self.low[usize::from(behind == Side::Home)];
        if low.as_ref().is_none_or(|(least, _)| wp < *least) {
            let point = LowPoint {
                down: g.score(behind.other()) - g.score(behind),
                clock: clock_of(g, None),
                win_pct: (source == WpSource::Feed).then(|| percent(wp)),
            };
            *low = Some((wp, point));
        }
    }
}

/// The feed's win probability is asked for close games only, so the last one can be from before a
/// score. Then the estimate is nearer.
fn home_wp(slate: &Slate, s: &Shown<'_>, cfg: &DirectorConfig) -> Option<(f32, WpSource)> {
    let id = &s.game.id;
    let feed = slate.wp_as_of(id, s.at).last().copied();
    let fresh = feed.filter(|(at, _)| slate.scores_between(id, at + SAME_PLAY_MS, s.at).is_empty());
    match fresh {
        Some((_, home)) => Some((home, WpSource::Feed)),
        None => {
            let unsaid = Game {
                win_prob: None,
                ..Game::clone(s.game)
            };
            inputs::home_wp(&unsaid, cfg)
        }
    }
}

/// A chance as the page says it. It happened, so it was not 0%.
fn percent(wp: f32) -> u8 {
    (wp * 100.0).round().clamp(1.0, 99.0) as u8
}

fn leader(g: &Game) -> Option<Side> {
    match g.margin(Side::Home) {
        0 => None,
        1.. => Some(Side::Home),
        _ => Some(Side::Away),
    }
}

/// The game is still to be played today, or is being played.
pub(super) fn to_come(now: Millis, s: &Shown<'_>, no_show: Millis) -> bool {
    match s.status {
        GameStatus::Final | GameStatus::Postponed => false,
        _ if on(s) => true,
        // A board can leave a game that was never played as it was.
        _ => s.game.starts_at.is_some_and(|at| now < at + no_show),
    }
}

/// The summary of these games, with the time each was first seen. None when there is nothing to tell.
pub(super) fn sum_up<'a>(
    games: impl Iterator<Item = (Millis, &'a Course)>,
    cfg: &DirectorConfig,
) -> Option<DaySummary> {
    let over: Vec<(Millis, &Course, &Game)> = games
        .filter_map(|(seen, c)| Some((seen, c, &**c.over.as_ref()?)))
        .collect();
    let at = over
        .iter()
        .map(|(seen, _, g)| g.starts_at.unwrap_or(*seen))
        .max()?;

    let mut swings: Vec<(f32, DayResult)> = Vec::new();
    let mut upsets: Vec<(f32, u8, DayResult)> = Vec::new();
    for (_, course, g) in &over {
        let Some(winner) = leader(g).filter(|_| g.card().is_none()) else {
            continue;
        };
        if let Some((wp, low)) = &course.low[usize::from(winner == Side::Home)] {
            if *wp <= SWING_MAX_WP {
                let low = Some(low.clone());
                swings.push((
                    *wp,
                    DayResult {
                        low,
                        ..result(g, cfg)
                    },
                ));
            }
        }
        if let Some(wp) = upset(g, winner, cfg) {
            let row = DayResult {
                pregame_pct: wp.map(percent),
                ..result(g, cfg)
            };
            // Without odds it is among the likelier ones, the best-ranked loser first.
            let order = wp.unwrap_or(cfg.upset.underdog_max_pregame_wp);
            let beat = g.team(winner.other()).rank.unwrap_or(u8::MAX);
            upsets.push((order, beat, row));
        }
    }
    swings.sort_by(|a, b| a.0.total_cmp(&b.0));
    upsets.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));

    let mut favorites: Vec<DayResult> = Vec::new();
    for star in &cfg.favorite_teams {
        for (_, _, g) in &over {
            for row in results_of(g, &star.key, cfg) {
                // Two favorites that met have one row.
                if !favorites.contains(&row) {
                    favorites.push(row);
                }
            }
        }
    }
    favorites.truncate(MAX_FAVORITES);

    if swings.is_empty() && upsets.is_empty() && favorites.is_empty() {
        return None;
    }
    Some(DaySummary {
        at,
        finals: over.len(),
        swings: swings.into_iter().take(MAX_SWINGS).map(|r| r.1).collect(),
        upsets: upsets.into_iter().take(MAX_UPSETS).map(|r| r.2).collect(),
        favorites,
    })
}

/// The winner was not expected to win: a clear underdog by the pregame odds, or unranked against a
/// ranked team that the odds did not have behind. Holds the winner's pregame chance when there is one.
fn upset(g: &Game, winner: Side, cfg: &DirectorConfig) -> Option<Option<f32>> {
    let wp = g.pregame.as_ref().map(|p| match winner {
        Side::Home => p.home_wp,
        Side::Away => 1.0 - p.home_wp,
    });
    let beat_ranked = g.team(winner).rank.is_none() && g.team(winner.other()).rank.is_some();
    let upset = match wp {
        Some(wp) => wp <= cfg.upset.underdog_max_pregame_wp || (beat_ranked && wp < 0.5),
        None => beat_ranked,
    };
    upset.then_some(wp)
}

/// A favorite's results in a game: one, or one for each of its bouts on a card.
fn results_of(g: &Game, key: &str, cfg: &DirectorConfig) -> Vec<DayResult> {
    match g.card() {
        Some(card) => card
            .bouts
            .iter()
            .filter(|b| b.fighters.iter().any(|f| team_key(g.sport, &f.id) == key))
            .filter_map(|b| bout_result(g, b, cfg))
            .collect(),
        None if [&g.away, &g.home].map(|t| team_key(g.sport, &t.id) == key) == [false; 2] => vec![],
        None => vec![result(g, cfg)],
    }
}

fn starred(g: &Game, id: &str, cfg: &DirectorConfig) -> bool {
    let key = team_key(g.sport, id);
    cfg.favorite_teams.iter().any(|f| f.key == key)
}

fn result(g: &Game, cfg: &DirectorConfig) -> DayResult {
    let side = |side: Side| {
        let team: &Team = g.team(side);
        ResultSide {
            name: team.name.clone(),
            rank: team.rank,
            score: Some(g.score(side)),
            favorite: starred(g, &team.id, cfg),
        }
    };
    let winner = leader(g);
    let first = winner.unwrap_or(Side::Away);
    DayResult {
        game_id: g.id.clone(),
        sport: g.sport,
        sides: [side(first), side(first.other())],
        won: winner.is_some(),
        low: None,
        pregame_pct: None,
        how: None,
    }
}

/// None for a bout that was called off, and while the result is not in.
fn bout_result(g: &Game, bout: &Bout, cfg: &DirectorConfig) -> Option<DayResult> {
    let r = bout
        .result
        .as_ref()
        .filter(|_| bout.phase == BoutPhase::Over)?;
    let side = |f: &Fighter| ResultSide {
        name: f.name.clone(),
        rank: None,
        score: None,
        favorite: starred(g, &f.id, cfg),
    };
    let [a, b] = &bout.fighters;
    let sides = if r.winner == Some(1) {
        [side(b), side(a)]
    } else {
        [side(a), side(b)]
    };
    let how = r.winner.and(match (r.method, stopped(bout, r)) {
        (_, Some(how)) => Some(format!("{how} · {}", end_time(g, r))),
        (Some(Method::Decision), None) => Some("by decision".into()),
        (_, None) => None,
    });
    Some(DayResult {
        game_id: g.id.clone(),
        sport: g.sport,
        sides,
        won: r.winner.is_some(),
        low: None,
        pregame_pct: None,
        how,
    })
}

/// How a bout that did not go to the judges ended.
pub(super) fn stopped(bout: &Bout, r: &BoutResult) -> Option<&'static str> {
    match r.method {
        Some(Method::Submission) => Some("by submission"),
        Some(Method::Knockout) => Some("by KO/TKO"),
        Some(Method::Decision) => None,
        // Most PFL bouts: the feed has only the round and the time.
        None if r.round < bout.rounds || r.at_secs < ROUND_SECS => Some("by stoppage"),
        None => None,
    }
}

/// "R1 3:07".
pub(super) fn end_time(g: &Game, r: &BoutResult) -> String {
    format!("{} {}", g.sport.period_label(r.round), clock(r.at_secs))
}

#[cfg(test)]
mod tests {
    use super::super::tests::Day;
    use super::super::{NO_SHOW_MS, SETTLE_MS};
    use super::*;
    use crate::director::config::FavoriteTeamRef;
    use crate::fight::test_support::{set, six_bouts};
    use crate::model::test_support::{card_game, game, soccer_at};
    use crate::model::{Pregame, WinProb};

    const MIN: Millis = 60_000;
    const HOUR: Millis = 60 * MIN;
    /// Saturday, November 14, 2026, 00:00 UTC.
    const SATURDAY: Millis = 1_794_614_400_000;
    const NOON: Millis = SATURDAY + 12 * HOUR;

    /// A game of Saturday noon at this score, away first.
    fn at(id: &str, score: (u16, u16), period: u8, clock_secs: u32) -> Game {
        Game {
            away_score: score.0,
            home_score: score.1,
            period,
            clock_secs,
            starts_at: Some(NOON),
            win_prob: None,
            ..game(id)
        }
    }

    fn done(g: Game) -> Game {
        Game {
            status: GameStatus::Final,
            period: 4,
            clock_secs: 0,
            ..g
        }
    }

    fn over(id: &str, score: (u16, u16)) -> Game {
        done(at(id, score, 4, 0))
    }

    /// The away side had this chance before the game.
    fn odds(g: Game, away: f32) -> Game {
        let pregame = Pregame {
            game_id: g.id.clone(),
            home_wp: 1.0 - away,
            spread: None,
            season_type: None,
        };
        Game {
            pregame: Some(pregame),
            ..g
        }
    }

    fn ranked(mut g: Game, away: Option<u8>, home: Option<u8>) -> Game {
        (g.away.rank, g.home.rank) = (away, home);
        g
    }

    fn star(day: &mut Day, keys: &[&str]) {
        let star = |key: &&str| FavoriteTeamRef {
            key: (*key).into(),
            weight: 1.0,
        };
        day.cfg.favorite_teams = keys.iter().map(star).collect();
    }

    /// These games are the whole day, and it has been over for long enough.
    fn told(day: &mut Day, games: &[Game]) -> Option<DaySummary> {
        day.board(NOON + 4 * HOUR, games);
        day.tick(NOON + 4 * HOUR + SETTLE_MS);
        day.log.summary().map(|s| DaySummary::clone(s))
    }

    fn ids(rows: &[DayResult]) -> Vec<&str> {
        rows.iter().map(|r| r.game_id.as_str()).collect()
    }

    #[test]
    fn it_comes_when_the_days_last_game_is_over() {
        let mut day = Day::default();
        star(&mut day, &["college_football:cwt"]);
        let late = |status| Game {
            starts_at: Some(NOON + 7 * HOUR),
            status,
            ..game("late")
        };
        let tomorrow = Game {
            starts_at: Some(NOON + 24 * HOUR),
            status: GameStatus::Scheduled,
            ..game("sunday")
        };
        let early = over("early", (21, 20));
        let mut now = NOON + 4 * HOUR;
        let to_come = late(GameStatus::Scheduled);
        day.board(now, &[early.clone(), to_come, tomorrow.clone()]);
        now += HOUR;
        day.tick(now);
        assert!(day.log.summary().is_none(), "one more tonight");
        now = NOON + 8 * HOUR;
        let on = late(GameStatus::InProgress);
        day.board(now, &[early.clone(), on.clone(), tomorrow.clone()]);
        let last = [early.clone(), done(on.clone()), tomorrow.clone()];
        now = NOON + 10 * HOUR;
        day.board(now, &last);
        day.tick(now + SETTLE_MS - 1);
        assert!(day.log.summary().is_none(), "not at once");
        day.tick(now + SETTLE_MS);
        let first = day.log.summary().expect("over").clone();
        assert_eq!((first.at, first.finals), (NOON + 7 * HOUR, 2));
        assert_eq!(ids(&first.favorites), ["early", "late"]);

        // Nothing new: the same one, also once the slate has dropped the finals.
        day.board(now + 2 * MIN, &last);
        assert!(Arc::ptr_eq(&first, day.log.summary().unwrap()));
        day.slate = Slate::default();
        day.board(now + 8 * HOUR, std::slice::from_ref(&tomorrow));
        assert!(Arc::ptr_eq(&first, day.log.summary().unwrap()));

        // Another day begins.
        let kickoff = Game {
            status: GameStatus::InProgress,
            ..tomorrow
        };
        day.board(NOON + 24 * HOUR, &[kickoff]);
        assert!(day.log.summary().is_none());
    }

    #[test]
    fn a_final_taken_back_takes_it_back() {
        let mut day = Day::default();
        star(&mut day, &["college_football:cwt"]);
        assert!(told(&mut day, &[over("g", (21, 20))]).is_some());
        let now = NOON + 5 * HOUR;
        day.board(now, &[at("g", (21, 20), 4, 3)]);
        assert!(day.log.summary().is_none());
        day.board(now + MIN, &[over("g", (21, 23))]);
        day.tick(now + MIN + SETTLE_MS);
        let row = &day.log.summary().unwrap().favorites[0];
        assert_eq!(row.sides.each_ref().map(|s| s.score), [Some(23), Some(21)]);
    }

    #[test]
    fn it_waits_for_a_delayed_stream() {
        let mut day = Day::default();
        star(&mut day, &["college_football:cwt"]);
        day.behind.insert("g".into(), 40_000);
        let now = NOON + 3 * HOUR;
        day.board(now, &[at("g", (21, 20), 4, 9)]);
        day.board(now + MIN, &[over("g", (21, 20))]);
        // The picture gets to the final 40 seconds after the feed.
        for later in [40_000, SETTLE_MS, 40_000 + SETTLE_MS - 1] {
            day.tick(now + MIN + later);
            assert!(day.log.summary().is_none());
        }
        day.tick(now + MIN + 40_000 + SETTLE_MS);
        assert!(day.log.summary().is_some());
    }

    #[test]
    fn a_game_that_will_not_be_played_is_not_waited_for() {
        let with = |status, starts_at| Game {
            status,
            starts_at,
            ..game("other")
        };
        let shows = |other: Game| {
            let mut day = Day::default();
            star(&mut day, &["college_football:cwt"]);
            let mut own = over("g", (21, 20));
            own.away.id = "cwt".into();
            let mut other = other;
            other.away.id = "eru".into();
            told(&mut day, &[own, other]).is_some()
        };
        assert!(shows(with(GameStatus::Postponed, Some(NOON))));
        assert!(!shows(with(GameStatus::Delayed, Some(NOON))));
        assert!(!shows(with(GameStatus::Scheduled, Some(NOON))));
        let long_ago = NOON + 4 * HOUR - NO_SHOW_MS;
        assert!(shows(with(GameStatus::Scheduled, Some(long_ago))));
        assert!(shows(with(GameStatus::Scheduled, None)));
    }

    #[test]
    fn a_swing_is_a_win_from_far_behind() {
        let mut day = Day::default();
        let boards = |away: (u16, u16), home: (u16, u16), near: (u16, u16), led: (u16, u16)| {
            [
                at("down 17", away, 3, 600),
                at("feed", home, 2, 300),
                at("near", near, 1, 600),
                at("lost", led, 4, 200),
            ]
        };
        day.board(NOON, &boards((0, 0), (0, 0), (0, 0), (0, 0)));
        let now = NOON + 2 * HOUR;
        day.board(now, &boards((3, 20), (14, 0), (0, 3), (0, 24)));
        // The feed says it for one of them. The others have an estimate.
        day.slate.push_win_prob_at("feed", 0.02, now + 1_000);
        day.tick(now + 1_000);
        let s = told(
            &mut day,
            &[
                over("down 17", (24, 23)),
                over("feed", (14, 17)),
                over("near", (10, 3)),
                over("lost", (17, 24)),
            ],
        )
        .expect("two swings");
        // Three down in the first quarter is not far, and the side that was far down lost.
        assert_eq!(ids(&s.swings), ["feed", "down 17"]);
        assert_eq!(s.finals, 4);
        let low = |i: usize| s.swings[i].low.clone().unwrap();
        let feed = LowPoint {
            down: 14,
            clock: Some("Q2 5:00".into()),
            win_pct: Some(2),
        };
        assert_eq!(low(0), feed);
        assert_eq!((low(1).down, low(1).win_pct), (17, None), "an estimate");
        assert_eq!(s.swings[0].sides[0].name, "Ironwood State", "the winner");
        assert!(s.upsets.is_empty() && s.favorites.is_empty());
    }

    #[test]
    fn a_win_probability_from_before_a_score_is_not_used() {
        let mut day = Day::default();
        let board = |away, home| at("g", (away, home), 4, 60);
        day.board(NOON, &[board(20, 17)]);
        day.slate.push_win_prob_at("g", 0.40, NOON);
        // Home was well in it before this touchdown. Nobody asked the feed again.
        for later in [2, 5] {
            day.board(NOON + later * MIN, &[board(27, 17)]);
        }
        let s = told(&mut day, &[over("g", (27, 30))]).expect("a swing");
        let low = s.swings[0].low.as_ref().unwrap();
        assert_eq!((low.down, low.win_pct), (10, None));
    }

    #[test]
    fn an_upset_is_by_the_odds_or_the_rankings() {
        let mut day = Day::default();
        let away_won = |id: &str| over(id, (24, 20));
        let games = [
            odds(away_won("long shot"), 0.12),
            odds(away_won("likely"), 0.60),
            // The favorite won.
            odds(over("chalk", (20, 24)), 0.12),
            ranked(away_won("no odds"), None, Some(4)),
            // Unranked, but the odds had it ahead.
            ranked(odds(away_won("better"), 0.55), None, Some(22)),
            ranked(odds(away_won("close"), 0.45), None, Some(9)),
            ranked(away_won("both ranked"), Some(12), Some(3)),
        ];
        let s = told(&mut day, &games).expect("upsets");
        assert_eq!(ids(&s.upsets), ["long shot", "no odds", "close"]);
        let pct: Vec<_> = s.upsets.iter().map(|r| r.pregame_pct).collect();
        assert_eq!(pct, [Some(12), None, Some(45)]);
        assert_eq!(s.upsets[1].sides[1].rank, Some(4));
    }

    #[test]
    fn favorites_are_in_the_users_order_and_one_row_each() {
        let mut day = Day::default();
        let teams = |id: &str, away: &str, home: &str, score| {
            let mut g = over(id, score);
            (g.away.id, g.home.id) = (away.into(), home.into());
            g
        };
        let mut draw = soccer_at("draw", 90);
        (draw.away_score, draw.home_score) = (1, 1);
        (draw.status, draw.starts_at) = (GameStatus::Final, Some(NOON));
        // The same number in another sport is another team.
        draw.home.id = "7".into();
        let games = [
            teams("a", "1", "2", (7, 3)),
            teams("b", "7", "8", (0, 9)),
            draw,
        ];
        let stars = [
            "soccer:7",
            "college_football:7",
            "college_football:2",
            "college_football:1",
        ];
        star(&mut day, &stars);
        let s = told(&mut day, &games).expect("favorites");
        assert_eq!(ids(&s.favorites), ["draw", "b", "a"]);
        let starred = |i: usize| s.favorites[i].sides.each_ref().map(|t| t.favorite);
        assert!(!s.favorites[0].won);
        assert_eq!(starred(0), [false, true], "the away side is first");
        assert_eq!(starred(1), [false, true], "it lost");
        assert_eq!(starred(2), [true, true], "they met");
    }

    #[test]
    fn a_starred_fighter_has_its_bout() {
        let mut bouts = six_bouts();
        let end = |winner, method| BoutResult {
            winner,
            method,
            round: 1,
            at_secs: 187,
        };
        let ends = [
            end(Some(1), Some(Method::Submission)),
            end(None, None),
            end(Some(0), Some(Method::Decision)),
        ];
        for bout in &mut bouts {
            set(bout, BoutPhase::Over, 1, 0);
        }
        set(&mut bouts[3], BoutPhase::CalledOff, 0, 0);
        for (bout, end) in bouts.iter_mut().zip(ends) {
            bout.result = Some(end);
        }
        let mut day = Day::default();
        // The last one's bout was called off.
        star(&mut day, &["mma:e1b", "mma:e2a", "mma:p1b", "mma:p2a"]);
        let card = Game {
            starts_at: Some(NOON),
            ..card_game("card", bouts)
        };
        let s = told(&mut day, &[card]).expect("fighters");
        let rows: Vec<_> = s
            .favorites
            .iter()
            .map(|r| (r.sides[0].name.as_str(), r.won, r.how.as_deref()))
            .collect();
        assert_eq!(
            rows,
            [
                ("Bert Be1", true, Some("by submission · R1 3:07")),
                ("Alan Ae2", false, None),
                ("Alan Ap1", true, Some("by decision")),
            ]
        );
        assert_eq!(s.favorites[0].sides[0].score, None);
        assert!(s.favorites[2].sides[1].favorite, "the one who lost");
    }

    #[test]
    fn a_day_with_nothing_to_tell_has_none() {
        let mut day = Day::default();
        assert_eq!(told(&mut day, &[over("g", (3, 40))]), None);
        // Starring one of the teams afterwards is enough.
        star(&mut day, &["college_football:iws"]);
        day.tick(NOON + 5 * HOUR);
        assert_eq!(day.log.summary().unwrap().favorites.len(), 1);
    }

    #[test]
    fn a_chance_is_never_said_to_be_none() {
        assert_eq!([0.0, 0.004, 0.126, 0.999].map(percent), [1, 1, 13, 99]);
        let g = Game {
            win_prob: Some(WinProb::new(0.0)),
            ..at("g", (0, 0), 4, 60)
        };
        assert_eq!(leader(&g), None);
    }
}
