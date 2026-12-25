//! The top-game ranking (ez-019): which games come first when the app opens.
//!
//! Every sport lands on one 0 to 1 scale, in two layers:
//! - **Global**, the same for everyone: live excitement, stakes and freshness
//!   ([`global_score`]). [`TopGames`] keeps these and computes them again every
//!   [`RankingConfig::refresh_secs`], not on every snapshot.
//! - **Personal**, on every request ([`TopGames::rank`]): the best games overall plus the user's
//!   own, weighed by their leagues and teams, with long runs of one league broken up.
//!
//! [`feed`] turns a scoreboard into a [`GameInput`]; the numbers are in `ranking.json`. The
//! director's FeatureScore, which picks the featured tile, is a different job.
//!
//! ADR-017: why it lives here and what each input maps to. See docs/adrs/017-top-game-ranking.md.

pub mod config;
pub mod feed;
#[cfg(test)]
mod tests;

pub use config::RankingConfig;

use crate::model::{GameId, GameStatus, Millis, Sport};
use config::{DiversityConfig, PersonalConfig};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BTreeSet, VecDeque};

/// The spec's sport names: the keys of the sport table in `ranking.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SportId {
    Nfl,
    Cfb,
    Nba,
    Cbb,
    Soccer,
    Nhl,
    Mlb,
    /// No EndZone board sends this yet.
    Tennis,
    /// A sport with no row of its own, played from 0 to 1. MMA is here: a card is as far along as
    /// the share of its bouts that are over.
    Other,
}

impl From<Sport> for SportId {
    fn from(s: Sport) -> Self {
        match s {
            Sport::ProFootball => SportId::Nfl,
            Sport::CollegeFootball => SportId::Cfb,
            Sport::Basketball => SportId::Nba,
            Sport::CollegeBasketball => SportId::Cbb,
            Sport::Soccer => SportId::Soccer,
            Sport::Hockey => SportId::Nhl,
            Sport::Baseball => SportId::Mlb,
            Sport::Mma => SportId::Other,
        }
    }
}

/// The spec's game `status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Live,
    Upcoming,
    Final,
}

impl Phase {
    /// A halftime, an intermission and a weather delay are still live. `None` for a postponed
    /// game: it is not on today, so it has no place.
    pub fn of(status: GameStatus) -> Option<Self> {
        match status {
            GameStatus::Scheduled => Some(Phase::Upcoming),
            GameStatus::InProgress
            | GameStatus::Halftime
            | GameStatus::Intermission
            | GameStatus::Delayed => Some(Phase::Live),
            GameStatus::Final => Some(Phase::Final),
            GameStatus::Postponed => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Stage {
    Preseason,
    #[default]
    Regular,
    /// In no feed, so no board sets it (docs/OPEN_QUESTIONS.md).
    PlayoffImplications,
    Postseason,
    Championship,
}

/// Moments that add to a live game's excitement (spec section 6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpecialEvent {
    RedZoneLate,
    TwoMinDrill,
    #[serde(rename = "lead_change_final_2m")]
    LeadChangeFinal2m,
    PenaltyKick,
    RedCard,
    StoppageTime,
    EmptyNet,
    LatePowerPlay,
    BasesLoaded,
    NoHitterWatch,
    MatchPoint,
    FinalSetTiebreak,
    Custom,
}

/// The spec's `progress_raw`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Progress {
    /// Minutes, outs or sets played, in the unit of the total.
    pub elapsed: f64,
    /// Only when the match sets its own length (tennis). Otherwise the sport's.
    pub total_regulation: Option<f64>,
    pub is_overtime: bool,
}

/// The spec's `stakes`. The default is a game the feed says nothing about.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Stakes {
    pub stage: Stage,
    /// 0 to 1, where 1 is the best team. Missing for an unranked team.
    pub home_rank_norm: Option<f64>,
    pub away_rank_norm: Option<f64>,
    /// 0 to 1: how far apart the teams were before the game.
    pub pregame_underdog_gap: f64,
    pub is_underdog_leading_or_tied: bool,
}

/// The spec's Game object (section 3). [`feed::game_input`] builds it from a board.
#[derive(Debug, Clone, PartialEq)]
pub struct GameInput {
    pub game_id: GameId,
    pub sport: SportId,
    pub league_id: String,
    pub status: Phase,
    /// Missing when the feed has no time.
    pub start_at: Option<Millis>,
    /// Missing until the game ends, and when nobody saw it end.
    pub end_at: Option<Millis>,
    /// Missing when how the game is going may not be used, because the stream has not shown it.
    pub progress: Option<Progress>,
    pub home_score: f64,
    pub away_score: f64,
    pub win_probability_home: Option<f64>,
    pub stakes: Stakes,
    pub special_events: Vec<SpecialEvent>,
    pub home_team_id: String,
    pub away_team_id: String,
    /// The fighters on a card besides the two in its main event, who are the home and away sides.
    pub undercard_ids: Vec<String>,
}

/// The spec's User Profile object. There is one local user, so it has no id.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UserProfile {
    /// As [`feed::team_key`] writes them.
    pub favorite_team_ids: BTreeSet<String>,
    pub followed_league_ids: BTreeSet<String>,
    /// Always empty for now: the app keeps no history of what was watched.
    pub recently_engaged_league_ids: BTreeSet<String>,
    /// Always empty for now: there is no setting to ignore a sport.
    pub ignored_sport_ids: BTreeSet<SportId>,
}

impl UserProfile {
    fn follows(&self, g: &GameInput) -> bool {
        self.followed_league_ids.contains(&g.league_id)
    }

    fn has_favorite_in(&self, g: &GameInput) -> bool {
        [&g.home_team_id, &g.away_team_id]
            .into_iter()
            .chain(&g.undercard_ids)
            .any(|id| self.favorite_team_ids.contains(id))
    }
}

/// A game's global score and the parts it is made of.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GlobalScore {
    /// E, 0 to 1.2. Only a live game has any.
    pub excitement: f64,
    /// S, 0 to 1.
    pub stakes: f64,
    /// T, 0 to 1.
    pub freshness: f64,
    pub total: f64,
}

/// Spec 4: `w_e * E + w_s * S + w_t * T`.
pub fn global_score(g: &GameInput, now: Millis, cfg: &RankingConfig) -> GlobalScore {
    let w = match g.status {
        Phase::Upcoming => &cfg.weights.upcoming,
        Phase::Live | Phase::Final => &cfg.weights.default,
    };
    let excitement = excitement(g, cfg);
    let stakes = stakes(g, cfg);
    let freshness = freshness(g, now, cfg);
    GlobalScore {
        excitement,
        stakes,
        freshness,
        total: w.excitement * excitement + w.stakes * stakes + w.freshness * freshness,
    }
}

/// P: the share of regulation played. Time past regulation adds nothing; overtime has its own
/// fixed value.
fn progress(g: &GameInput, cfg: &RankingConfig) -> f64 {
    let Some(p) = &g.progress else {
        return 0.0;
    };
    if p.is_overtime {
        return cfg.excitement.overtime_progress;
    }
    let total = p
        .total_regulation
        .or(cfg.sports.of(g.sport).total_regulation)
        .unwrap_or(0.0);
    if total <= 0.0 {
        return 0.0;
    }
    (p.elapsed / total).clamp(0.0, 1.0)
}

/// C: from the win probability, or from the score gap when the feed has none.
fn closeness(g: &GameInput, cfg: &RankingConfig) -> f64 {
    match g.win_probability_home.filter(|w| w.is_finite()) {
        Some(w) => 1.0 - 2.0 * (w.clamp(0.0, 1.0) - 0.5).abs(),
        None => {
            let gap = (g.home_score - g.away_score).abs();
            (-(gap / cfg.sports.of(g.sport).close_margin).powi(2)).exp()
        }
    }
}

/// E (spec 5.1).
fn excitement(g: &GameInput, cfg: &RankingConfig) -> f64 {
    if g.status != Phase::Live || g.progress.is_none() {
        return 0.0;
    }
    let e = &cfg.excitement;
    let rules = cfg.sports.of(g.sport);
    let events: f64 = g
        .special_events
        .iter()
        .filter_map(|s| rules.event_bonus.get(s))
        .sum();
    let p = progress(g, cfg);
    let base = closeness(g, cfg) * (e.base + e.progress * p * p);
    (base + events.min(e.event_bonus_cap)).min(e.max)
}

/// S (spec 5.2).
fn stakes(g: &GameInput, cfg: &RankingConfig) -> f64 {
    let c = &cfg.stakes;
    let s = &g.stakes;
    let home = s.home_rank_norm.unwrap_or(c.unranked_norm);
    let away = s.away_rank_norm.unwrap_or(c.unranked_norm);
    let upset = g.status == Phase::Live
        && progress(g, cfg) > c.upset_after_progress
        && s.is_underdog_leading_or_tied;
    c.stage_weight * c.stages.of(s.stage)
        + c.quality_weight * (home + away) / 2.0
        + c.upset_weight * if upset { s.pregame_underdog_gap } else { 0.0 }
}

/// T (spec 5.3).
fn freshness(g: &GameInput, now: Millis, cfg: &RankingConfig) -> f64 {
    let f = &cfg.freshness;
    match g.status {
        Phase::Live => f.live,
        Phase::Upcoming => match g.start_at.map(|at| minutes(now, at)) {
            Some(m) if m <= f.soon_min => f.soon,
            Some(m) if m <= f.later_min => {
                let share = (m - f.soon_min) / (f.later_min - f.soon_min);
                f.soon + (f.later - f.soon) * share
            }
            _ => f.beyond,
        },
        Phase::Final => match g.end_at.map(|at| minutes(at, now)) {
            Some(m) if m <= f.final_window_min => {
                f.final_start * (-m.max(0.0) / f.final_decay_min).exp()
            }
            _ => 0.0,
        },
    }
}

/// Minutes from `from` to `to`. Negative when `to` is earlier.
fn minutes(from: Millis, to: Millis) -> f64 {
    (to as f64 - from as f64) / 60_000.0
}

/// Spec 4 and 5.4: `global * M_user + B_fav`.
pub fn final_score(
    g: &GameInput,
    global: f64,
    user: &UserProfile,
    now: Millis,
    cfg: &RankingConfig,
) -> f64 {
    let p = &cfg.personal;
    let mut multiplier = 1.0;
    if user.follows(g) {
        multiplier *= p.followed_league;
    } else if user.recently_engaged_league_ids.contains(&g.league_id) {
        multiplier *= p.recent_league;
    }
    if user.ignored_sport_ids.contains(&g.sport) {
        multiplier *= p.ignored_sport;
    }
    let boost = if user.has_favorite_in(g) {
        favorite_boost(g, now, p)
    } else {
        0.0
    };
    global * multiplier + boost
}

fn favorite_boost(g: &GameInput, now: Millis, p: &PersonalConfig) -> f64 {
    let within = |mins: Option<f64>, limit: f64| mins.is_some_and(|m| m <= limit);
    match g.status {
        Phase::Live => p.favorite_live,
        Phase::Upcoming
            if within(
                g.start_at.map(|at| minutes(now, at)),
                p.favorite_upcoming_min,
            ) =>
        {
            p.favorite_upcoming
        }
        Phase::Final if within(g.end_at.map(|at| minutes(at, now)), p.favorite_final_min) => {
            p.favorite_final
        }
        Phase::Upcoming | Phase::Final => 0.0,
    }
}

/// A game in the user's order.
#[derive(Debug, Clone, Copy)]
pub struct Ranked<'a> {
    pub game: &'a GameInput,
    /// The spec's FinalScore.
    pub score: f64,
}

impl Ranked<'_> {
    /// Best first. Equal scores go by game id, so the order never flickers.
    fn order(&self, other: &Self) -> Ordering {
        other
            .score
            .total_cmp(&self.score)
            .then_with(|| self.game.game_id.cmp(&other.game.game_id))
    }
}

/// Spec 7: past three games in a row from a league the user does not follow, the next one gives way
/// to a game from another league that is close behind it: within one step for the fourth in a row,
/// two for the fifth. The other game moves up, so games from one league keep their own order. With
/// nothing that close, the run goes on.
///
/// Each phase has its own run. Live, upcoming and finished games are different lists on screen, so
/// a run of games about to start must not cost a live game its place.
fn spread_leagues<'a>(
    sorted: Vec<Ranked<'a>>,
    user: &UserProfile,
    cfg: &DiversityConfig,
) -> Vec<Ranked<'a>> {
    let mut rest: VecDeque<Ranked<'a>> = sorted.into();
    let mut out: Vec<Ranked<'a>> = Vec::with_capacity(rest.len());
    // Every pass moves one game to `out`, so this ends.
    while let Some(next) = rest.pop_front() {
        match gives_way_to(&next, &out, &rest, user, cfg).and_then(|at| rest.remove(at)) {
            Some(other) => {
                rest.push_front(next);
                out.push(other);
            }
            None => out.push(next),
        }
    }
    out
}

/// The place in `rest` of the game that goes before `next`, when `next` would make a run too long.
fn gives_way_to(
    next: &Ranked<'_>,
    out: &[Ranked<'_>],
    rest: &VecDeque<Ranked<'_>>,
    user: &UserProfile,
    cfg: &DiversityConfig,
) -> Option<usize> {
    if user.follows(next.game) {
        return None;
    }
    let same_phase = |g: &Ranked<'_>| g.game.status == next.game.status;
    let same_league = |g: &Ranked<'_>| g.game.league_id == next.game.league_id;
    let run = out
        .iter()
        .rev()
        .filter(|g| same_phase(g))
        .take_while(|g| same_league(g))
        .count();
    let extra = (run + 1).saturating_sub(cfg.max_run);
    if extra == 0 {
        return None;
    }
    let reach = next.score - cfg.penalty * extra as f64;
    rest.iter()
        .position(|g| same_phase(g) && !same_league(g) && g.score > reach)
}

/// What must not wait for the next global pass: a game that appeared, started or ended, and one
/// whose picture went back to an older board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SlateKey {
    pub game_id: GameId,
    pub status: Phase,
    pub score_pending: bool,
    /// The moment of the feed the picture has reached.
    pub at: Millis,
}

impl SlateKey {
    /// Scores made for `self` still stand for `shown`. When a stream's delay grows by more than
    /// the time that passed, they come from a board its picture has not reached.
    fn stands_for(&self, shown: &Self) -> bool {
        self.game_id == shown.game_id
            && self.status == shown.status
            && self.score_pending == shown.score_pending
            && self.at <= shown.at
    }
}

/// The ranking: its numbers, the user, and the cached global layer.
#[derive(Debug, Clone)]
pub struct TopGames {
    cfg: RankingConfig,
    user: UserProfile,
    /// When the global layer last ran. `None` before the first pass.
    scored_at: Option<Millis>,
    slate: Vec<SlateKey>,
    /// Best global score first.
    games: Vec<(GameInput, f64)>,
}

impl TopGames {
    pub fn new(cfg: RankingConfig, user: UserProfile) -> Self {
        Self {
            cfg,
            user,
            scored_at: None,
            slate: Vec::new(),
            games: Vec::new(),
        }
    }

    pub fn config(&self) -> &RankingConfig {
        &self.cfg
    }

    /// New settings. They apply to the next [`TopGames::rank`].
    pub fn configure(&mut self, cfg: RankingConfig, user: UserProfile) {
        *self = Self::new(cfg, user);
    }

    /// The cached global scores still stand for this slate.
    pub fn is_current(&self, now: Millis, slate: &[SlateKey]) -> bool {
        let refresh_ms = self.cfg.refresh_secs * 1000;
        self.scored_at
            .is_some_and(|at| now >= at && now - at < refresh_ms)
            && self.slate.len() == slate.len()
            && self.slate.iter().zip(slate).all(|(k, s)| k.stands_for(s))
    }

    /// The global layer: score every active, upcoming and recently finished game.
    pub fn score(&mut self, now: Millis, slate: Vec<SlateKey>, games: Vec<GameInput>) {
        let window = self.cfg.freshness.final_window_min;
        self.games = games
            .into_iter()
            .filter(|g| {
                g.status != Phase::Final || g.end_at.is_some_and(|at| minutes(at, now) <= window)
            })
            .map(|g| {
                let total = global_score(&g, now, &self.cfg).total;
                (g, total)
            })
            .collect();
        self.games
            .sort_by(|(a, x), (b, y)| y.total_cmp(x).then_with(|| a.game_id.cmp(&b.game_id)));
        self.slate = slate;
        self.scored_at = Some(now);
    }

    /// The personal layer: this user's order, best first. The view takes the top N, because
    /// Home filters by sport before it cuts the list.
    pub fn rank(&self, now: Millis) -> Vec<Ranked<'_>> {
        let mut games: Vec<Ranked<'_>> = self
            .games
            .iter()
            .enumerate()
            .filter(|(place, (g, _))| {
                *place < self.cfg.candidate_limit
                    || self.user.follows(g)
                    || self.user.has_favorite_in(g)
            })
            .map(|(_, (game, global))| Ranked {
                game,
                score: final_score(game, *global, &self.user, now, &self.cfg),
            })
            .collect();
        games.sort_by(Ranked::order);
        spread_leagues(games, &self.user, &self.cfg.diversity)
    }
}
