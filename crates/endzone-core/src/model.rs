//! Core data model shared by adapters, the director, the break detector and the UI snapshot.
//!
//! Field conventions:
//! - Times are milliseconds on an injected clock ([`Millis`]); game clocks are seconds left in the
//!   period.
//! - Field position is `yards_to_goal`: yards between the ball and the end zone the offense is
//!   attacking (1..=99). Red zone means `yards_to_goal <= 20`.
//! - Win probability is the **home** team's probability in `0.0..=1.0`.

use crate::fight::{self, FightCard, Promotion};
use serde::{Deserialize, Serialize};

/// Milliseconds on the engine clock (simulated in replay/demo, wall clock when live).
pub type Millis = u64;

/// Opaque game identifier (adapter-specific, stable across polls).
pub type GameId = String;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Home,
    Away,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Home => Side::Away,
            Side::Away => Side::Home,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub id: String,
    /// Short abbreviation shown in bugs and captions (e.g. "CWT").
    pub abbr: String,
    /// Display name (e.g. "Coldwater Tech").
    pub name: String,
    /// Team colour as `#rrggbb` (placeholder colours in demo data).
    pub color: String,
    /// Poll rank, if ranked.
    pub rank: Option<u8>,
    /// Nickname ("Ridge") when it differs from [`Team::name`]. Empty on older saves.
    #[serde(default)]
    pub short_name: String,
    /// Other names the feed uses for this school ("Southern California" for a team
    /// shown as "USC"). Empty when the feed has none.
    #[serde(default)]
    pub aliases: Vec<String>,
    /// HTTPS logo from the data feed. Empty when the feed has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    /// Conference or division name from the feed, when it has one. ESPN only sends an id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conference: Option<String>,
    /// ESPN `alternateColor`, `#rrggbb`. Absent when the feed has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alternate_color: Option<String>,
    /// The feed sent no usable colour. `color` still holds a placeholder so older callers keep working.
    /// Thumbnail fields use the neutral slate whenever this is set.
    #[serde(default, skip_serializing_if = "skip_color_missing")]
    pub color_missing: bool,
    /// The feed's location ("Middle Tennessee"). Empty when it sent none. News matching reads it
    /// as a longer name (ez-012); it stays off the UI snapshot.
    #[serde(default, skip_serializing)]
    pub location: String,
    /// The feed's mascot ("Blue Raiders"). Empty when it sent none. News matching counts shared
    /// mascots (ez-012); it stays off the UI snapshot.
    #[serde(default, skip_serializing)]
    pub mascot: String,
}

fn skip_color_missing(v: &bool) -> bool {
    !*v
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GameStatus {
    Scheduled,
    InProgress,
    Halftime,
    /// Period break that is not a halftime. Hockey uses this between periods.
    Intermission,
    Final,
    /// Play stopped (weather, field conditions) and expected to resume. Baseball uses this.
    Delayed,
    /// Not played today: postponed, or suspended to finish another day.
    Postponed,
}

impl GameStatus {
    /// The game is on or may resume today. A delayed game keeps being polled.
    pub fn is_live(self) -> bool {
        matches!(
            self,
            GameStatus::InProgress | GameStatus::Halftime | GameStatus::Delayed
        )
    }

    /// Nothing more of this game is played today: it ended, or it was called off.
    pub fn is_over(self) -> bool {
        matches!(self, GameStatus::Final | GameStatus::Postponed)
    }
}

/// Which sport a game belongs to. College football is the serde default only so older fixtures
/// and saved games that have no `sport` field still load; every live board tags its sport.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize,
)]
#[serde(rename_all = "snake_case")]
pub enum Sport {
    #[default]
    CollegeFootball,
    ProFootball,
    Hockey,
    /// The four-quarter pro game.
    Basketball,
    /// Innings, outs and a count instead of a game clock. The scoreboard path is one the user
    /// typed; nothing in the code names a league.
    Baseball,
    /// Two 20:00 halves, 5:00 overtimes, a 30 s shot clock and media timeouts under 16, 12, 8
    /// and 4 minutes of each half.
    CollegeBasketball,
    /// Two 45:00 halves on a clock that counts up, with stoppage time added at the end of each
    /// half. Periods 3 and 4 are the two 15:00 halves of extra time; 5 is a penalty shootout.
    /// No TV timeouts while the ball is in play, so the only breaks are halftime and the pause
    /// before extra time.
    Soccer,
    /// A card of bouts ([`crate::fight`]): three or five 5:00 rounds each, no score, and a gap
    /// between two bouts. The game is the whole card, so the period is the round of the bout that
    /// is on. UFC and PFL each have their own board ([`Board`]).
    Mma,
}

/// One scoreboard. A sport has one, except MMA, where UFC and PFL each have their own. When a board
/// was last read, how many games it had and which games it dropped are kept for each of them, so
/// one that stops answering does not speak for the other. ADR-018, see docs/adrs/018-fight-cards.md.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Board {
    pub sport: Sport,
    /// Only for MMA.
    pub promotion: Option<Promotion>,
}

impl Board {
    pub const fn of(sport: Sport) -> Self {
        Self {
            sport,
            promotion: None,
        }
    }

    pub const fn fights(promotion: Promotion) -> Self {
        Self {
            sport: Sport::Mma,
            promotion: Some(promotion),
        }
    }
}

impl From<Sport> for Board {
    fn from(sport: Sport) -> Self {
        Self::of(sport)
    }
}

/// A team from the league list, not from today's scoreboard. Favorites can star a team
/// that has no game on the date being shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogTeam {
    pub id: String,
    pub name: String,
    pub abbr: String,
    pub sport: Sport,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    /// The list's location ("Middle Tennessee"). Empty when it sent none. News matching only.
    #[serde(default, skip_serializing)]
    pub location: String,
    /// The list's mascot ("Blue Raiders"). Empty when it sent none. News matching only.
    #[serde(default, skip_serializing)]
    pub mascot: String,
}

/// The league mark a scoreboard sends for its league (ez-012). A news thumbnail with no
/// confident team shows it at the sport level. Learned at runtime; nothing ships with the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeagueMark {
    pub sport: Sport,
    /// The board's short league name ("NFL"), else its full name.
    pub label: String,
    /// The board's full league name. A soccer story uses the mark only when the headline and
    /// this name both say FIFA.
    pub name: String,
    /// The mark for light backgrounds (https; the shell rewrites it to `ezlogo:`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    /// The mark drawn for dark backgrounds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo_dark: Option<String>,
}

/// Seconds in one half of a soccer match.
const SOCCER_HALF_SECS: u32 = 45 * 60;
/// Seconds in one half of soccer extra time.
const SOCCER_EXTRA_HALF_SECS: u32 = 15 * 60;
/// A college basketball overtime.
const CBB_OT_SECS: u32 = 5 * 60;

impl Sport {
    pub fn is_football(self) -> bool {
        matches!(self, Sport::CollegeFootball | Sport::ProFootball)
    }

    pub fn is_baseball(self) -> bool {
        self == Sport::Baseball
    }

    /// Pro or college basketball.
    pub fn is_basketball(self) -> bool {
        matches!(self, Sport::Basketball | Sport::CollegeBasketball)
    }

    /// A running game clock the picture can read. Baseball has none. A fight has one, and it is not
    /// used yet: no live bout has been seen, so neither the feed's clock nor the one on the picture
    /// is known to line up, and a stream that waits for a match could never be featured.
    pub fn has_game_clock(self) -> bool {
        !matches!(self, Sport::Baseball | Sport::Mma)
    }

    /// The broadcast clock counts up from kickoff ("67:12") instead of down. Only soccer.
    /// [`Game::clock_secs`] still holds the seconds left in the period for every sport; see
    /// [`Game::match_secs`] for the count-up reading.
    pub fn clock_counts_up(self) -> bool {
        self == Sport::Soccer
    }

    /// Broadcasts take commercials while the game is on (timeouts, period ends, TV timeouts).
    /// Soccer does not: the clock never stops for one, so a missing scorebug is a replay or a
    /// cutaway, never a commercial. Halftime, the break before extra time and the final are
    /// period states, not commercials, and still apply. A fight does not either: in a round or in
    /// the corner, a missing scorebug is a replay. The gap between two bouts is an intermission.
    pub fn in_play_commercials(self) -> bool {
        !matches!(self, Sport::Soccer | Sport::Mma)
    }

    /// The scorebug is on the picture whenever the game is, so without it the picture is a replay,
    /// a studio shot or lost. ADR-018: a fight's clock is up only in a round. In the corner, after the
    /// finish and on the walkouts there is none, and the card is on all the same. See
    /// docs/adrs/018-fight-cards.md.
    pub fn scorebug_stays_up(self) -> bool {
        self != Sport::Mma
    }

    /// Media timeouts: the first dead ball under each of these marks (seconds left in the half)
    /// is a TV timeout. Official for the college game (16:00, 12:00, 8:00, 4:00). Empty for
    /// every other sport.
    pub fn media_timeout_marks(self) -> &'static [u32] {
        match self {
            Sport::CollegeBasketball => &[960, 720, 480, 240],
            _ => &[],
        }
    }

    /// Stable key used with a team id so the same number in two sports is two teams.
    pub fn favorite_id(self) -> &'static str {
        match self {
            Sport::CollegeFootball => "college_football",
            Sport::ProFootball => "pro_football",
            Sport::Hockey => "hockey",
            Sport::Basketball => "pro_basketball",
            Sport::Baseball => "baseball",
            Sport::CollegeBasketball => "college_basketball",
            Sport::Soccer => "soccer",
            Sport::Mma => "mma",
        }
    }

    /// Regulation periods (innings for baseball, halves for college basketball and soccer, the
    /// rounds of the longest bout for MMA). Anything later is overtime, extra time or extra innings.
    pub fn periods(self) -> u8 {
        match self {
            Sport::Mma => 5,
            Sport::Hockey => 3,
            Sport::Baseball => 9,
            Sport::CollegeBasketball | Sport::Soccer => 2,
            Sport::CollegeFootball | Sport::ProFootball | Sport::Basketball => 4,
        }
    }

    /// Length of one regulation period, in seconds. Baseball has no clock; 0.
    pub fn period_secs(self) -> u32 {
        match self {
            Sport::Hockey => 20 * 60,
            Sport::Basketball => 12 * 60,
            Sport::CollegeBasketball => 20 * 60,
            Sport::Soccer => SOCCER_HALF_SECS,
            Sport::CollegeFootball | Sport::ProFootball => 15 * 60,
            Sport::Mma => fight::ROUND_SECS,
            Sport::Baseball => 0,
        }
    }

    /// Length of `period` in seconds, overtime included: a college basketball overtime is
    /// 5:00 and a half of soccer extra time 15:00. Other sports use [`Sport::period_secs`].
    pub fn period_len_secs(self, period: u8) -> u32 {
        match self {
            Sport::CollegeBasketball if period > self.periods() => CBB_OT_SECS,
            Sport::Soccer if period > self.periods() => SOCCER_EXTRA_HALF_SECS,
            _ => self.period_secs(),
        }
    }

    /// Match seconds already played when `period` starts, on a count-up clock: soccer's second
    /// half starts at 45:00, extra time at 90:00 and 105:00.
    pub fn period_start_secs(self, period: u8) -> u32 {
        (1..period.max(1))
            .map(|p| self.period_len_secs(p))
            .sum::<u32>()
    }

    /// A count-up reading (`match_secs`, as a soccer scorebug shows it) as the period and the
    /// seconds left in it, the way the feed history keeps the clock. `period` is the half the
    /// picture or the feed says it is; without one it is read off the time. `None` in stoppage
    /// time (past the end of the half, where the feed clock sits at 0:00) and for count-down
    /// sports.
    pub fn count_down(self, match_secs: u32, period: Option<u8>) -> Option<(u8, u32)> {
        if !self.clock_counts_up() {
            return None;
        }
        let last = self.periods() + 2;
        let p = period
            .filter(|p| (1..=last).contains(p))
            .unwrap_or_else(|| {
                (1..=last)
                    .find(|p| match_secs <= self.period_start_secs(*p) + self.period_len_secs(*p))
                    .unwrap_or(last)
            });
        let start = self.period_start_secs(p);
        let end = start + self.period_len_secs(p);
        (match_secs >= start && match_secs <= end).then(|| (p, end - match_secs))
    }

    /// Margin that still counts as one score. A field goal and a goal are not the same thing. A
    /// card has no score, so here and below its margin is always 0.
    pub fn one_score(self) -> i32 {
        match self {
            Sport::Hockey | Sport::Baseball | Sport::Soccer | Sport::Mma => 1,
            Sport::Basketball | Sport::CollegeBasketball => 4,
            Sport::CollegeFootball | Sport::ProFootball => 8,
        }
    }

    /// Lead at which the game is no longer close. Three goals is a separated hockey or soccer
    /// game. Three points is still one score in football. Five runs is a separated baseball game.
    pub fn separated_by(self) -> i32 {
        match self {
            Sport::Hockey | Sport::Soccer | Sport::Mma => 3,
            Sport::Baseball => 5,
            Sport::Basketball | Sport::CollegeBasketball => 12,
            Sport::CollegeFootball | Sport::ProFootball => 17,
        }
    }

    /// Seconds left in the final period that count as late. Baseball is late by inning
    /// (see [`Game::baseball_late`]) and a bout by round, so this is 0 there.
    pub fn late_secs(self) -> u32 {
        match self {
            Sport::Hockey => 10 * 60,
            Sport::Basketball | Sport::CollegeBasketball => 5 * 60,
            Sport::Soccer => 15 * 60,
            Sport::CollegeFootball | Sport::ProFootball => 8 * 60,
            Sport::Baseball | Sport::Mma => 0,
        }
    }

    /// Clock prefix: `Q4`, `P3`, `R2`, `1st half`, `OT`. Baseball: the inning number (`7`, `10`);
    /// the half is drawn separately (see [`BaseballState::half`]). Soccer: `1st half`,
    /// `2nd half`, `ET1`, `ET2`, `Pens` (its clock label is the minute, see
    /// [`Game::minute_label`]).
    pub fn period_label(self, period: u8) -> String {
        let n = self.periods();
        match self {
            Sport::Baseball => return period.to_string(),
            Sport::Mma => return format!("R{period}"),
            Sport::Soccer => {
                return match period {
                    0 | 1 => "1st half".into(),
                    2 => "2nd half".into(),
                    3 => "ET1".into(),
                    4 => "ET2".into(),
                    _ => "Pens".into(),
                }
            }
            _ => {}
        }
        if period > n {
            let ot = period - n;
            if ot == 1 {
                "OT".into()
            } else {
                format!("OT{ot}")
            }
        } else if self == Sport::Hockey {
            format!("P{period}")
        } else if self == Sport::CollegeBasketball {
            if period <= 1 {
                "1st half".into()
            } else {
                "2nd half".into()
            }
        } else {
            format!("Q{period}")
        }
    }
}

/// Down-and-distance situation for a live game.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Situation {
    pub possession: Option<Side>,
    /// 1..=4, `None` on kickoffs / tries / between plays.
    pub down: Option<u8>,
    /// Yards to gain. Ignored when `goal_to_go`.
    pub distance: Option<u8>,
    pub goal_to_go: bool,
    /// Yards from the ball to the goal line the offense attacks (1..=99).
    pub yards_to_goal: Option<u8>,
    /// Explicit red-zone flag from the feed when available.
    pub is_red_zone: bool,
    /// Try (PAT / two-point) in progress.
    pub is_try: bool,
    /// Basketball and hockey: the board's last play is a whistle, a timeout or the end of a period
    /// (ez-058). `None` when the board has no last play, and for every other sport.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub play_stopped: Option<bool>,
    /// Hockey: the power-play flag of the game's situation resource (ez-059). `None` when it was
    /// not read lately. The board has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub power_play: Option<bool>,
    /// Hockey: who is on the ice, from the game's summary.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skaters: Option<Skaters>,
}

/// Hockey: the players of one side on the ice (ez-059).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnIce {
    /// Without the goalie.
    pub skaters: u8,
    pub goalie: bool,
}

/// Hockey: both sides on the ice (ez-059).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Skaters {
    pub away: OnIce,
    pub home: OnIce,
}

impl Skaters {
    pub fn on(&self, side: Side) -> OnIce {
        match side {
            Side::Away => self.away,
            Side::Home => self.home,
        }
    }

    /// The side on a power play and how many skaters it is up. The extra attacker for a pulled
    /// goalie does not make one.
    pub fn advantage(&self) -> Option<(Side, u8)> {
        let men = |s: OnIce| s.skaters.saturating_sub(u8::from(!s.goalie));
        let (away, home) = (men(self.away), men(self.home));
        match away.cmp(&home) {
            std::cmp::Ordering::Equal => None,
            std::cmp::Ordering::Greater => Some((Side::Away, away - home)),
            std::cmp::Ordering::Less => Some((Side::Home, home - away)),
        }
    }
}

impl Situation {
    /// Red zone from the explicit flag or field position.
    pub fn in_red_zone(&self) -> bool {
        self.is_red_zone || self.yards_to_goal.is_some_and(|y| y <= 20)
    }
}

/// Which half of the inning the scoreboard is in. `Middle` and `End` are the gaps between
/// halves (the scoreboard says "Mid 5th" / "End 5th"), when broadcasts take a commercial.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InningHalf {
    #[default]
    Top,
    Middle,
    Bottom,
    End,
}

impl InningHalf {
    /// A half in which someone is batting.
    pub fn in_play(self) -> bool {
        matches!(self, InningHalf::Top | InningHalf::Bottom)
    }

    /// The side batting in this half (`None` between halves).
    pub fn batting(self) -> Option<Side> {
        match self {
            InningHalf::Top => Some(Side::Away),
            InningHalf::Bottom => Some(Side::Home),
            InningHalf::Middle | InningHalf::End => None,
        }
    }

    /// Short words for labels and captions: "Top", "Mid", "Bot", "End".
    pub fn short(self) -> &'static str {
        match self {
            InningHalf::Top => "Top",
            InningHalf::Middle => "Mid",
            InningHalf::Bottom => "Bot",
            InningHalf::End => "End",
        }
    }
}

/// Live baseball state from the scoreboard: inning half, outs, count, runners and the line
/// (hits/errors). `Game::period` is the inning. Absent for every other sport.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseballState {
    pub half: InningHalf,
    /// 0..=3. Three outs shows briefly before the half flips.
    pub outs: u8,
    pub balls: u8,
    pub strikes: u8,
    pub on_first: bool,
    pub on_second: bool,
    pub on_third: bool,
    /// Feed id of the pitcher on the mound, when the scoreboard names one. A change inside a
    /// half-inning is a pitching change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pitcher: Option<String>,
    pub away_hits: u16,
    pub home_hits: u16,
    pub away_errors: u16,
    pub home_errors: u16,
    /// 1 or 2 when the same teams play twice on the slate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doubleheader_game: Option<u8>,
}

impl BaseballState {
    pub fn runners_on(&self) -> u8 {
        u8::from(self.on_first) + u8::from(self.on_second) + u8::from(self.on_third)
    }

    /// A runner on second or third.
    pub fn risp(&self) -> bool {
        self.on_second || self.on_third
    }

    pub fn bases_loaded(&self) -> bool {
        self.on_first && self.on_second && self.on_third
    }

    pub fn hits(&self, side: Side) -> u16 {
        match side {
            Side::Home => self.home_hits,
            Side::Away => self.away_hits,
        }
    }

    pub fn errors(&self, side: Side) -> u16 {
        match side {
            Side::Home => self.home_errors,
            Side::Away => self.away_errors,
        }
    }

    /// Bases as words: "bases empty", "runner on 2nd", "runners on 1st & 3rd", "bases loaded".
    pub fn bases_words(&self) -> String {
        let on: Vec<&str> = [
            (self.on_first, "1st"),
            (self.on_second, "2nd"),
            (self.on_third, "3rd"),
        ]
        .iter()
        .filter(|(b, _)| *b)
        .map(|(_, w)| *w)
        .collect();
        match on.len() {
            0 => "bases empty".into(),
            1 => format!("runner on {}", on[0]),
            2 => format!("runners on {} & {}", on[0], on[1]),
            _ => "bases loaded".into(),
        }
    }
}

/// Live soccer extras from the scoreboard: stoppage time and cards. Absent for every other sport.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoccerState {
    /// Seconds into the stoppage time at the end of the current half ("45'+2'" is 120). The
    /// period clock sits at 0:00 meanwhile.
    #[serde(default)]
    pub added_secs: u32,
    /// Yellow cards shown, `[away, home]`.
    #[serde(default)]
    pub yellow: [u8; 2],
    /// Red cards shown (a second yellow included), `[away, home]`.
    #[serde(default)]
    pub red: [u8; 2],
}

/// One team stat row from the scoreboard, as the feed prints it ("48.6", "7/18").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamStat {
    /// Generic words ("Field goal %", "Shots on target").
    pub label: String,
    pub away: String,
    pub home: String,
}

/// A broadcast/channel label from the data feed, used to auto-match tiles to games.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Broadcast {
    pub name: String,
}

/// Home win probability at a point in time.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinProb {
    pub home: f32,
}

impl WinProb {
    pub fn new(home: f32) -> Self {
        Self {
            home: home.clamp(0.0, 1.0),
        }
    }
    pub fn for_side(self, side: Side) -> f32 {
        match side {
            Side::Home => self.home,
            Side::Away => 1.0 - self.home,
        }
    }
}

/// One per-play win-probability point (e.g. ESPN summary `winprobability`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinProbPoint {
    pub game_id: GameId,
    pub play_id: String,
    pub play_number: u32,
    pub home: f32,
}

/// Preseason, regular season or postseason, when a feed says (ESPN scoreboards carry
/// `season.type`). Drives the director's playoff multiplier and the ranking's stakes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SeasonType {
    Preseason,
    Regular,
    Postseason,
}

impl SeasonType {
    /// Parse a feed label ("preseason", "regular", "postseason", "post"). Anything else is
    /// unknown.
    pub fn from_label(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "preseason" | "pre" => Some(SeasonType::Preseason),
            "regular" => Some(SeasonType::Regular),
            "postseason" | "post" | "playoffs" | "playoff" => Some(SeasonType::Postseason),
            _ => None,
        }
    }
}

/// Pregame expectation for a game: the upset bonus reads it. The ESPN scoreboard's odds fill it
/// when a usable price is present; the demo slate fills it too. A game with no odds has none.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pregame {
    pub game_id: GameId,
    /// Home pregame win probability.
    pub home_wp: f32,
    /// Home spread (negative = home favoured), if known.
    pub spread: Option<f32>,
    /// Season type from the pregame row, when it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season_type: Option<SeasonType>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayType {
    Rush,
    Pass,
    Sack,
    Kickoff,
    Punt,
    FieldGoalGood,
    FieldGoalMissed,
    Touchdown,
    ExtraPoint,
    TwoPoint,
    Safety,
    Turnover,
    Penalty,
    Timeout,
    EndPeriod,
    EndHalf,
    EndGame,
    Other,
}

impl PlayType {
    /// A scrimmage snap (or kick) visible on the broadcast as live action.
    pub fn is_snap(self) -> bool {
        !matches!(
            self,
            PlayType::Timeout | PlayType::EndPeriod | PlayType::EndHalf | PlayType::EndGame
        )
    }

    pub fn is_scoring(self) -> bool {
        matches!(
            self,
            PlayType::Touchdown | PlayType::FieldGoalGood | PlayType::Safety
        )
    }
}

/// One play from a play-by-play feed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Play {
    pub id: String,
    pub game_id: GameId,
    /// Monotonic order within the game.
    pub seq: u32,
    pub period: u8,
    pub clock_secs: u32,
    pub play_type: PlayType,
    /// Side with the ball when the play started.
    pub offense: Option<Side>,
    pub down: Option<u8>,
    pub distance: Option<u8>,
    pub yards_to_goal: Option<u8>,
    pub home_score: u16,
    pub away_score: u16,
    pub text: String,
    /// When the play happened on the engine clock (wallclock), if the feed provides it.
    pub wallclock: Option<Millis>,
    /// Possession changed on this play (turnover, punt, kickoff, score).
    #[serde(default)]
    pub change_of_possession: bool,
}

impl Play {
    pub fn is_scoring(&self) -> bool {
        self.play_type.is_scoring()
    }
}

/// A game on the slate as of the latest poll.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: GameId,
    /// College football when a feed or an old fixture doesn't say.
    #[serde(default)]
    pub sport: Sport,
    pub home: Team,
    pub away: Team,
    pub home_score: u16,
    pub away_score: u16,
    pub status: GameStatus,
    pub period: u8,
    /// Seconds left in the period.
    pub clock_secs: u32,
    pub situation: Situation,
    pub win_prob: Option<WinProb>,
    pub pregame: Option<Pregame>,
    pub broadcasts: Vec<Broadcast>,
    /// Text of the last play, if the scoreboard has it.
    pub last_play_text: Option<String>,
    /// Kickoff or first pitch, unix milliseconds. Missing on older feeds and the demo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub starts_at: Option<u64>,
    /// Inning half, outs, count and runners. Only baseball games carry this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseball: Option<BaseballState>,
    /// Preseason, regular season or postseason, when the scoreboard says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season_type: Option<SeasonType>,
    /// The headline the board puts on the event ("World Series - Game 2"). The ranking and the
    /// thumbnail's championship tag read the title round from it. None on most games.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// The feed's number for the tournament the game belongs to. The College Football Playoff is
    /// 98. None on most games.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tournament_id: Option<u32>,
    /// Stoppage time and cards. Only soccer games carry this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub soccer: Option<SoccerState>,
    /// Team stat rows the scoreboard carries (college basketball and soccer boards). Empty
    /// when the feed has none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub team_stats: Vec<TeamStat>,
    /// The league's short name as the feed sends it with the board (the scoreboard's league
    /// abbreviation). Home's league chips show it. None when the feed has none (the demo).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub league: Option<String>,
    /// Records, the line and the forecast as the board has them (ez-023). Only the game page
    /// reads this. None when the board has none of it (the demo).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matchup_info: Option<Box<crate::matchup::BoardMatchup>>,
    /// The bouts of the card. Only MMA games carry this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fight_card: Option<Box<FightCard>>,
}

impl Game {
    /// Preseason, regular season or postseason: the board's word, else the pregame row's.
    pub fn season(&self) -> Option<SeasonType> {
        self.season_type
            .or_else(|| self.pregame.as_ref().and_then(|p| p.season_type))
    }

    /// The scheduled start is still ahead and play has not begun, so no stream may be opened for
    /// this game yet (ez-035). A game the feed already has in play is never held back. No start
    /// time (the demo, or a feed that lists the game as TBD): there is nothing to compare, so
    /// `false`.
    ///
    /// ADR-018: the gate is the whole card's for MMA, not one bout's. `starts_at` is the earliest
    /// time on the card, and one bout in play puts the card in play ([`FightCard::roll_up`]). See
    /// docs/adrs/018-fight-cards.md.
    pub fn before_start(&self, now: Millis) -> bool {
        let waiting = match self.status {
            GameStatus::Scheduled | GameStatus::Postponed => true,
            GameStatus::Delayed => self.period == 0,
            GameStatus::InProgress
            | GameStatus::Halftime
            | GameStatus::Intermission
            | GameStatus::Final => false,
        };
        waiting && self.starts_at.is_some_and(|at| at > now)
    }

    /// The scoreboard this game is on.
    pub fn board(&self) -> Board {
        Board {
            sport: self.sport,
            promotion: self.card().map(|c| c.promotion),
        }
    }

    /// The fight card, only for an MMA game.
    pub fn card(&self) -> Option<&FightCard> {
        self.fight_card
            .as_deref()
            .filter(|_| self.sport == Sport::Mma)
    }

    /// A fight card that is on the air with no round on: the fighters of the next bout are coming
    /// out. The tile is live, and there is nothing for the director to cut to yet.
    pub fn walkouts(&self) -> bool {
        self.sport == Sport::Mma && self.status == GameStatus::InProgress && self.period == 0
    }

    /// Soccer extras, only for a soccer game.
    pub fn pitch(&self) -> Option<&SoccerState> {
        self.soccer.as_ref().filter(|_| self.sport == Sport::Soccer)
    }

    /// Seconds into stoppage time at the end of this half (soccer only, else 0).
    pub fn added_secs(&self) -> u32 {
        self.pitch().map_or(0, |s| s.added_secs)
    }

    /// The clock as a broadcast scorebug shows it. Count-down sports: [`Game::clock_secs`].
    /// Soccer: match seconds played, stoppage included (67:12 is 4032, "45'+2'" is 2820).
    pub fn match_secs(&self) -> u32 {
        if !self.sport.clock_counts_up() {
            return self.clock_secs;
        }
        let p = self.period.max(1);
        let len = self.sport.period_len_secs(p);
        self.sport.period_start_secs(p)
            + len.saturating_sub(self.clock_secs.min(len))
            + self.added_secs()
    }

    /// Soccer's minute: "67'", "45+2'", "90+4'", "105+1'". The minute being played, so 21:30
    /// is the 22nd minute.
    pub fn minute_label(&self) -> String {
        let p = self.period.max(1);
        let end = self.sport.period_start_secs(p) + self.sport.period_len_secs(p);
        let added = self.added_secs();
        if added > 0 {
            return format!("{}+{}'", end / 60, added.div_ceil(60).max(1));
        }
        let played = self.match_secs();
        format!("{}'", played.div_ceil(60).clamp(1, (end / 60).max(1)))
    }

    /// Soccer: the half's regulation time is up and stoppage is being played.
    pub fn in_stoppage(&self) -> bool {
        self.sport == Sport::Soccer && self.clock_secs == 0 && self.added_secs() > 0
    }

    /// Soccer: a penalty shootout (period 5 and later).
    pub fn shootout(&self) -> bool {
        self.sport == Sport::Soccer && self.period > self.sport.periods() + 2
    }

    /// Baseball state, only for a baseball game.
    pub fn diamond(&self) -> Option<&BaseballState> {
        self.baseball.as_ref().filter(|_| self.sport.is_baseball())
    }

    /// Late innings for baseball: the 7th or later.
    pub fn baseball_late(&self) -> bool {
        self.sport.is_baseball() && self.period >= 7
    }

    /// Extra innings.
    pub fn extra_innings(&self) -> bool {
        self.sport.is_baseball() && self.period > self.sport.periods()
    }

    pub fn team(&self, side: Side) -> &Team {
        match side {
            Side::Home => &self.home,
            Side::Away => &self.away,
        }
    }

    pub fn score(&self, side: Side) -> u16 {
        match side {
            Side::Home => self.home_score,
            Side::Away => self.away_score,
        }
    }

    /// Margin from `side`'s point of view (positive = leading).
    pub fn margin(&self, side: Side) -> i32 {
        i32::from(self.score(side)) - i32::from(self.score(side.other()))
    }

    /// Seconds left in regulation (0 in overtime or when final).
    pub fn regulation_secs_left(&self) -> u32 {
        let n = self.sport.periods();
        if self.period == 0 || self.period > n {
            return 0;
        }
        u32::from(n - self.period) * self.sport.period_secs() + self.clock_secs
    }

    /// Short matchup label like "CWT–IWS" (away first). A fight card goes by its main event:
    /// "Oliveira vs. Lopes".
    pub fn matchup(&self) -> String {
        let between = match self.sport {
            Sport::Mma => " vs. ",
            _ => "–",
        };
        format!("{}{between}{}", self.away.abbr, self.home.abbr)
    }

    /// The matchup in full: "Coastline Waves at Inland Storm". A fight card has a name of its own:
    /// "UFC 335: Oliveira vs. Lopes".
    pub fn title(&self) -> String {
        match self.card() {
            Some(card) => card.name.clone(),
            None => format!("{} at {}", self.away.name, self.home.name),
        }
    }
}

/// Per-tile commercial-break state (research §6.6).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BreakState {
    #[default]
    Live,
    LikelyBreak,
    /// A commercial. The serde name stays `break` so older snapshots still load.
    Break,
    Halftime,
    /// Period break that is not a halftime (a hockey intermission, a quarter break).
    Intermission,
    Final,
    /// Play is stopped for weather or field conditions (a baseball delay).
    Delay,
}

impl BreakState {
    /// The director may only feature LIVE tiles.
    pub fn is_live(self) -> bool {
        self == BreakState::Live
    }

    /// The game is not on: dim and mute. A likely break is only a warning.
    pub fn game_off(self) -> bool {
        matches!(
            self,
            BreakState::Break
                | BreakState::Halftime
                | BreakState::Intermission
                | BreakState::Final
                | BreakState::Delay
        )
    }
}

/// How a tile's break state is detected.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DetectionMode {
    /// Data prior plus scorebug confirmation from decoded frames.
    DataAndScorebug,
    /// Data only (DRM / provider windows / no frame access).
    DataOnly,
}

/// A user-drawn scorebug box in normalized frame coordinates (0..1).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BugBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// What a tile plays. See `sources` for how each kind is produced.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SourceKind {
    /// Built-in player (hls.js) for an HLS/HTTP URL.
    StreamUrl {
        url: String,
        #[serde(default)]
        headers: Vec<(String, String)>,
    },
    /// Embedded video player (video id only).
    VideoEmbed { video_id: String },
    /// Provider's own page in a separate window (remote-control mode, data-only detection).
    ProviderWindow { external_url: String },
    /// Antenna tuner / local relay channel (MPEG-TS or HLS URL from a lineup).
    Tuner {
        url: String,
        channel: String,
        name: String,
    },
    /// Placeholder canvas graphics used by demo mode.
    Demo,
}

impl SourceKind {
    /// Address this stream plays, so a later search can skip one already tried.
    /// A new access token or a trailing slash is the same stream. A different path is not.
    pub fn playback_key(&self) -> Option<String> {
        let raw = match self {
            Self::StreamUrl { url, .. } | Self::Tuner { url, .. } => url.as_str(),
            Self::ProviderWindow { external_url } => external_url.as_str(),
            Self::VideoEmbed { video_id } => video_id.as_str(),
            Self::Demo => return None,
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        if matches!(self, Self::VideoEmbed { .. }) {
            return Some(trimmed.to_string());
        }
        let bare = trimmed
            .split(['?', '#'])
            .next()
            .unwrap_or(trimmed)
            .trim_end_matches('/');
        if bare.is_empty() {
            return None;
        }
        let Some((scheme, rest)) = bare.split_once("://") else {
            return Some(bare.to_string());
        };
        let scheme = scheme.to_ascii_lowercase();
        let split = rest.find('/');
        let (auth, path) = match split {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, ""),
        };
        Some(format!("{scheme}://{}{path}", auth.to_ascii_lowercase()))
    }
}

/// A source the user added (never bundled).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    /// User-facing label (generic, e.g. "Antenna tuner · ch 4.1").
    pub label: String,
    pub kind: SourceKind,
    /// Channel/broadcast hint used to auto-match the source to a game.
    pub broadcast_hint: Option<String>,
    /// Stream title and other source text used to match a game. Empty on older saves.
    #[serde(default)]
    pub match_text: String,
    /// Where the source came from ("HLS stream URL", "Add-on manifest", "Local tuner").
    pub origin: String,
    /// A linear network, not a game stream. Commercial detection stays off for these:
    /// the network mark is learned only while a scorebug is up, and a channel has none.
    #[serde(default)]
    pub linear: bool,
    /// The user turned commercial detection off for this stream. It follows the source
    /// onto whichever tile is showing it. Halftime, a delay and the final still apply.
    /// Older saves default to detection on.
    #[serde(default)]
    pub breaks_off: bool,
}

impl Source {
    pub fn detection_mode(&self) -> DetectionMode {
        match self.kind {
            SourceKind::ProviderWindow { .. } | SourceKind::VideoEmbed { .. } => {
                DetectionMode::DataOnly
            }
            _ => DetectionMode::DataAndScorebug,
        }
    }
}

/// Longest lag a tile's stream can sit behind the data. A few minutes covers a slow feed.
pub const MAX_STREAM_DELAY_MS: u64 = 10 * 60 * 1000;

/// The range and default of a user-tunable duration in milliseconds. Each config module keeps
/// its own (`BudgetConfig`, `BreakConfig`, `BigMomentConfig`, `LatencyConfig`); Settings shows
/// the same numbers and the shell clamps every stored value into them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MsBounds {
    pub min: u64,
    pub max: u64,
    pub default: u64,
}

impl MsBounds {
    /// `v` clamped into the range.
    pub fn clamp(self, v: u64) -> u64 {
        v.clamp(self.min, self.max)
    }
}

/// One multiview slot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tile {
    /// Stable slot number, 0-based (keyboard `1`..`8` maps to 0..7).
    pub index: u8,
    pub source_id: Option<String>,
    pub game_id: Option<GameId>,
    /// How the game was matched: "schedule" (auto) or "manual".
    pub matched_by: Option<String>,
    /// How far this stream lags the data feed, in ms (positive = stream behind data).
    pub delay_ms: u64,
    /// Set when the user edits the delay. Picture matching leaves it alone until they follow again.
    #[serde(default)]
    pub delay_locked: bool,
    pub detection: DetectionMode,
    /// A linear network. The break detector stays off (see [`Source::linear`]).
    #[serde(default)]
    pub linear: bool,
    /// Commercial detection is off for this stream (see [`Source::breaks_off`]).
    /// Older saves default to detection on.
    #[serde(default)]
    pub breaks_off: bool,
    pub bug_box: Option<BugBox>,
}

impl Tile {
    pub fn new(index: u8) -> Self {
        Self {
            index,
            source_id: None,
            game_id: None,
            matched_by: None,
            delay_ms: 0,
            delay_locked: false,
            detection: DetectionMode::DataOnly,
            linear: false,
            breaks_off: false,
            bug_box: None,
        }
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use crate::fight::{test_support as cards, Bout, Fighter};

    pub fn team(abbr: &str, name: &str) -> Team {
        Team {
            id: abbr.to_lowercase(),
            abbr: abbr.into(),
            name: name.into(),
            color: "#888888".into(),
            rank: None,
            short_name: String::new(),
            aliases: Vec::new(),
            logo: None,
            conference: None,
            alternate_color: None,
            color_missing: false,
            location: String::new(),
            mascot: String::new(),
        }
    }

    /// A live game between two fictional teams.
    pub fn game(id: &str) -> Game {
        Game {
            id: id.into(),
            sport: Sport::CollegeFootball,
            home: team("IWS", "Ironwood State"),
            away: team("CWT", "Coldwater Tech"),
            home_score: 0,
            away_score: 0,
            status: GameStatus::InProgress,
            period: 1,
            clock_secs: 900,
            situation: Situation::default(),
            win_prob: Some(WinProb::new(0.5)),
            pregame: None,
            broadcasts: vec![],
            last_play_text: None,
            starts_at: None,
            baseball: None,
            season_type: None,
            note: None,
            tournament_id: None,
            soccer: None,
            team_stats: Vec::new(),
            league: None,
            matchup_info: None,
            fight_card: None,
        }
    }

    /// A live college basketball game, 1st half 20:00, no score.
    pub fn cbb_game(id: &str) -> Game {
        Game {
            sport: Sport::CollegeBasketball,
            period: 1,
            clock_secs: 20 * 60,
            win_prob: None,
            home: team("LKS", "Lakeshire"),
            away: team("ERU", "Ember Ridge"),
            ..game(id)
        }
    }

    /// A live soccer match at kickoff (1st half, 45:00 left in the half), no score.
    pub fn soccer_game(id: &str) -> Game {
        Game {
            sport: Sport::Soccer,
            period: 1,
            clock_secs: 45 * 60,
            win_prob: None,
            soccer: Some(SoccerState::default()),
            home: team("HBR", "Harbor City"),
            away: team("MDW", "Meadowvale"),
            ..game(id)
        }
    }

    /// A soccer match at minute `minute` of regulation (1..=90), no stoppage.
    pub fn soccer_at(id: &str, minute: u32) -> Game {
        let elapsed = minute.min(90) * 60;
        let (period, start): (u8, u32) = if elapsed <= 45 * 60 {
            (1, 0)
        } else {
            (2, 45 * 60)
        };
        Game {
            period,
            clock_secs: (start + 45 * 60).saturating_sub(elapsed),
            ..soccer_game(id)
        }
    }

    /// A live baseball game between two fictional teams, top of the 1st, no score.
    pub fn baseball_game(id: &str) -> Game {
        Game {
            sport: Sport::Baseball,
            period: 1,
            clock_secs: 0,
            win_prob: None,
            situation: Situation {
                possession: Some(Side::Away),
                ..Situation::default()
            },
            baseball: Some(BaseballState::default()),
            home: team("LKS", "Lakeshire"),
            away: team("ERU", "Ember Ridge"),
            ..game(id)
        }
    }

    /// A UFC card with these bouts. Its status, round and clock come from them, as in the parser.
    pub fn card_game(id: &str, bouts: Vec<Bout>) -> Game {
        let card = cards::card(bouts);
        let (status, period, clock_secs) = card.roll_up("STATUS_SCHEDULED", "pre");
        let side = |f: &Fighter| Team {
            id: f.id.clone(),
            short_name: f.last_name.clone(),
            color_missing: true,
            ..team(&f.last_name, &f.name)
        };
        let [away, home] = &card.main_event().expect("a main event").fighters;
        Game {
            sport: Sport::Mma,
            home: side(home),
            away: side(away),
            status,
            period,
            clock_secs,
            win_prob: None,
            league: Some("UFC".into()),
            fight_card: Some(Box::new(card)),
            ..game(id)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::*;
    use super::*;
    use crate::fight::test_support::{set, six_bouts};
    use crate::fight::BoutPhase;

    #[test]
    fn red_zone_from_flag_or_field_position() {
        let mut s = Situation::default();
        assert!(!s.in_red_zone());
        s.yards_to_goal = Some(21);
        assert!(!s.in_red_zone());
        s.yards_to_goal = Some(20);
        assert!(s.in_red_zone());
        let flagged = Situation {
            is_red_zone: true,
            ..Default::default()
        };
        assert!(flagged.in_red_zone());
    }

    /// ez-038: the gate is the whole card's. It opens at card start, or with the first bout that is
    /// on, and does not close again for a bout that comes later.
    #[test]
    fn a_fight_card_opens_at_card_start_or_with_its_first_live_bout() {
        const START: Millis = 10_000_000;
        const MAIN_CARD: Millis = START + 4 * 3_600_000;
        let card = |phase: Option<BoutPhase>| {
            let mut bouts = six_bouts();
            bouts[..4]
                .iter_mut()
                .for_each(|b| b.starts_at = Some(START));
            bouts[4..]
                .iter_mut()
                .for_each(|b| b.starts_at = Some(MAIN_CARD));
            if let Some(phase) = phase {
                set(&mut bouts[0], phase, 1, 200);
            }
            Game {
                starts_at: Some(START),
                ..card_game("card", bouts)
            }
        };
        let waiting = card(None);
        assert_eq!(waiting.status, GameStatus::Scheduled);
        assert!(waiting.before_start(START - 1));
        assert!(!waiting.before_start(START), "opens at card start");
        assert!(
            !waiting.before_start(MAIN_CARD - 1),
            "hours before the main card, and the main event's own time does not count"
        );
        for phase in [
            BoutPhase::Walkouts,
            BoutPhase::InRound,
            BoutPhase::BetweenRounds,
            BoutPhase::Over,
        ] {
            let early = card(Some(phase));
            assert!(
                !early.before_start(START - 60_000),
                "{phase:?} ahead of time"
            );
        }
        let mut off = card(None);
        off.status = GameStatus::Postponed;
        assert!(off.before_start(START - 1) && !off.before_start(START));
    }

    #[test]
    fn a_card_goes_by_its_main_event_and_its_own_name() {
        let mut bouts = six_bouts();
        let g = card_game("card", bouts.clone());
        assert_eq!(g.matchup(), "Am2 vs. Bm2");
        assert_eq!(g.title(), g.card().unwrap().name);
        assert_eq!(g.board(), Board::fights(Promotion::Ufc));
        assert_ne!(g.board(), Board::fights(Promotion::Pfl));
        assert!(!g.walkouts(), "not started");
        set(&mut bouts[0], BoutPhase::Walkouts, 0, 0);
        assert!(card_game("card", bouts.clone()).walkouts());
        set(&mut bouts[0], BoutPhase::InRound, 1, 300);
        assert!(!card_game("card", bouts).walkouts());

        let other = game("g");
        assert_eq!(other.matchup(), "CWT–IWS");
        assert_eq!(other.title(), "Coldwater Tech at Ironwood State");
        assert_eq!(other.board(), Board::of(Sport::CollegeFootball));
        assert!(!other.walkouts());
    }

    #[test]
    fn a_saved_game_from_before_fight_cards_still_loads() {
        let old = serde_json::to_value(game("g")).unwrap();
        assert!(
            old.get("fightCard").is_none(),
            "other sports save as before"
        );
        assert_eq!(serde_json::from_value::<Game>(old).unwrap(), game("g"));
        let g = card_game("card", six_bouts());
        let json = serde_json::to_value(&g).unwrap();
        assert_eq!(json["sport"], "mma");
        assert_eq!(json["fightCard"]["bouts"].as_array().unwrap().len(), 6);
        assert_eq!(serde_json::from_value::<Game>(json).unwrap(), g);
    }

    /// ez-035: a stream opens from the scheduled start, never before it.
    #[test]
    fn before_start_only_while_the_scheduled_start_is_ahead() {
        const START: Millis = 1_000_000;
        let mut g = game("g1");
        g.starts_at = Some(START);
        g.period = 0;
        for status in [
            GameStatus::Scheduled,
            GameStatus::Postponed,
            GameStatus::Delayed,
        ] {
            g.status = status;
            assert!(g.before_start(START - 1), "{status:?} before");
            assert!(!g.before_start(START), "{status:?} at the start");
            assert!(!g.before_start(START + 1), "{status:?} after");
        }
        // In play early, over, or stopped after play began: the feed says so, whatever the clock.
        g.period = 1;
        for status in [
            GameStatus::InProgress,
            GameStatus::Halftime,
            GameStatus::Intermission,
            GameStatus::Delayed,
            GameStatus::Final,
        ] {
            g.status = status;
            assert!(!g.before_start(START - 1), "{status:?}");
        }
        // TBD: no start time, so nothing says it is too early.
        g.status = GameStatus::Scheduled;
        g.period = 0;
        g.starts_at = None;
        assert!(!g.before_start(START));
    }

    #[test]
    fn regulation_time_and_margin() {
        let mut g = game("g1");
        g.period = 4;
        g.clock_secs = 131;
        g.home_score = 20;
        g.away_score = 17;
        assert_eq!(g.regulation_secs_left(), 131);
        assert_eq!(g.margin(Side::Away), -3);
        assert_eq!(g.margin(Side::Home), 3);
        g.period = 2;
        assert_eq!(g.regulation_secs_left(), 2 * 900 + 131);
        g.period = 5;
        assert_eq!(g.regulation_secs_left(), 0);
        assert_eq!(g.matchup(), "CWT–IWS");
        let mut hockey = game("h");
        hockey.sport = Sport::Hockey;
        hockey.period = 1;
        hockey.clock_secs = 30;
        assert_eq!(hockey.regulation_secs_left(), 2 * 1200 + 30);
        hockey.period = 4;
        assert_eq!(
            hockey.regulation_secs_left(),
            0,
            "past 3 periods is overtime"
        );
    }

    #[test]
    fn college_basketball_plays_two_20_minute_halves() {
        let mut g = cbb_game("c");
        assert_eq!(g.sport.periods(), 2);
        assert_eq!(g.sport.favorite_id(), "college_basketball");
        assert_eq!(g.sport.period_label(2), "2nd half");
        assert_eq!(g.sport.period_label(3), "OT");
        assert_eq!(g.sport.period_label(4), "OT2");
        g.period = 1;
        g.clock_secs = 600;
        assert_eq!(g.regulation_secs_left(), 1200 + 600);
        g.period = 2;
        g.clock_secs = 800;
        assert_eq!(g.regulation_secs_left(), 800);
        g.period = 3;
        assert_eq!(g.regulation_secs_left(), 0, "overtime");
        assert_eq!(g.sport.period_len_secs(3), 300);
        assert!(g.sport.is_basketball() && g.sport.in_play_commercials());
        assert!(!g.sport.clock_counts_up());
        assert_eq!(
            g.match_secs(),
            g.clock_secs,
            "a count-down clock reads as it is"
        );
    }

    #[test]
    fn soccer_counts_the_minute_up_with_stoppage_time() {
        let g = soccer_at("s", 67);
        assert_eq!((g.period, g.clock_secs), (2, 1380));
        assert_eq!(g.match_secs(), 4020);
        assert_eq!(g.minute_label(), "67'");
        assert_eq!(g.regulation_secs_left(), 1380);
        assert_eq!(soccer_at("s", 22).minute_label(), "22'");
        // 21:30 played is the 22nd minute.
        let mut early = soccer_game("s");
        early.clock_secs = 45 * 60 - (21 * 60 + 30);
        assert_eq!(early.minute_label(), "22'");
        // Stoppage time: the period clock sits at 0:00 and the added seconds run.
        let mut st = soccer_at("s", 90);
        st.soccer = Some(SoccerState {
            added_secs: 3 * 60,
            ..SoccerState::default()
        });
        assert!(st.in_stoppage());
        assert_eq!(st.minute_label(), "90+3'");
        assert_eq!(st.match_secs(), 90 * 60 + 180);
        let mut first = soccer_at("s", 45);
        first.soccer = Some(SoccerState {
            added_secs: 2 * 60,
            ..SoccerState::default()
        });
        assert_eq!(first.minute_label(), "45+2'");
        // Extra time halves are 15:00 and start at 90:00 and 105:00.
        let mut et = soccer_game("s");
        et.period = 3;
        et.clock_secs = 10 * 60;
        assert_eq!(et.match_secs(), 95 * 60);
        assert_eq!(et.minute_label(), "95'");
        assert_eq!(et.regulation_secs_left(), 0);
        assert_eq!(et.sport.period_label(3), "ET1");
        et.period = 5;
        assert!(et.shootout());
        assert!(!Sport::Soccer.in_play_commercials());
        assert!(Sport::Soccer.clock_counts_up() && Sport::Soccer.has_game_clock());
        assert_eq!(Sport::Soccer.favorite_id(), "soccer");
        assert_eq!(Sport::Soccer.one_score(), 1);
    }

    #[test]
    fn new_sports_round_trip_by_their_snake_case_names() {
        for (sport, name) in [
            (Sport::CollegeBasketball, "\"college_basketball\""),
            (Sport::Soccer, "\"soccer\""),
        ] {
            assert_eq!(serde_json::to_string(&sport).unwrap(), name);
            assert_eq!(serde_json::from_str::<Sport>(name).unwrap(), sport);
        }
        // A game saved before the soccer fields existed still loads.
        let mut g = soccer_at("s", 10);
        g.soccer = None;
        let v = serde_json::to_value(&g).unwrap();
        assert!(v.get("soccer").is_none() && v.get("teamStats").is_none());
        let back: Game = serde_json::from_value(v).unwrap();
        assert_eq!(back.added_secs(), 0);
    }

    #[test]
    fn win_prob_clamps_and_flips() {
        let wp = WinProb::new(1.4);
        assert_eq!(wp.home, 1.0);
        assert!((WinProb::new(0.35).for_side(Side::Away) - 0.65).abs() < 1e-6);
    }

    #[test]
    fn play_type_classification() {
        assert!(PlayType::Rush.is_snap());
        assert!(PlayType::Kickoff.is_snap());
        assert!(!PlayType::Timeout.is_snap());
        assert!(!PlayType::EndPeriod.is_snap());
        assert!(PlayType::Touchdown.is_scoring());
        assert!(!PlayType::ExtraPoint.is_scoring());
    }

    #[test]
    fn provider_windows_are_data_only() {
        let s = Source {
            id: "s1".into(),
            label: "Provider window".into(),
            kind: SourceKind::ProviderWindow {
                external_url: "https://watch.example.com/game".into(),
            },
            broadcast_hint: None,
            match_text: String::new(),
            origin: "Add-on manifest".into(),
            linear: false,
            breaks_off: false,
        };
        assert_eq!(s.detection_mode(), DetectionMode::DataOnly);
    }
}
