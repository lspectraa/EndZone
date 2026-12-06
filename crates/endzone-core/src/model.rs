//! Core data model shared by adapters, the director, the break detector and the UI snapshot.
//!
//! Field conventions:
//! - Times are milliseconds on an injected clock ([`Millis`]); game clocks are seconds left in the
//!   period.
//! - Field position is `yards_to_goal`: yards between the ball and the end zone the offense is
//!   attacking (1..=99). Red zone means `yards_to_goal <= 20`.
//! - Win probability is the **home** team's probability in `0.0..=1.0`.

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
}

/// Which sport a game belongs to. College football is the default so older fixtures and the
/// college-football feed stay unchanged.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize,
)]
#[serde(rename_all = "snake_case")]
pub enum Sport {
    #[default]
    CollegeFootball,
    ProFootball,
    Hockey,
    Basketball,
    /// Innings, outs and a count instead of a game clock. The scoreboard path is one the user
    /// typed; nothing in the code names a league.
    Baseball,
}

impl Sport {
    pub fn is_football(self) -> bool {
        matches!(self, Sport::CollegeFootball | Sport::ProFootball)
    }

    pub fn is_baseball(self) -> bool {
        self == Sport::Baseball
    }

    /// A running game clock the picture can read. Baseball has none.
    pub fn has_game_clock(self) -> bool {
        !self.is_baseball()
    }

    /// Stable key used with a team id so the same number in two sports is two teams.
    pub fn favorite_id(self) -> &'static str {
        match self {
            Sport::CollegeFootball => "college_football",
            Sport::ProFootball => "pro_football",
            Sport::Hockey => "hockey",
            Sport::Basketball => "pro_basketball",
            Sport::Baseball => "baseball",
        }
    }

    /// Regulation periods (innings for baseball). Anything later is overtime / extra innings.
    pub fn periods(self) -> u8 {
        match self {
            Sport::Hockey => 3,
            Sport::Baseball => 9,
            Sport::CollegeFootball | Sport::ProFootball | Sport::Basketball => 4,
        }
    }

    /// Length of one regulation period, in seconds. Baseball has no clock; 0.
    pub fn period_secs(self) -> u32 {
        match self {
            Sport::Hockey => 20 * 60,
            Sport::Basketball => 12 * 60,
            Sport::CollegeFootball | Sport::ProFootball => 15 * 60,
            Sport::Baseball => 0,
        }
    }

    /// Margin that still counts as one score. A field goal and a goal are not the same thing.
    pub fn one_score(self) -> i32 {
        match self {
            Sport::Hockey | Sport::Baseball => 1,
            Sport::Basketball => 4,
            Sport::CollegeFootball | Sport::ProFootball => 8,
        }
    }

    /// Lead at which the game is no longer close. Three goals is a separated hockey game.
    /// Three points is still one score in football. Five runs is a separated baseball game.
    pub fn separated_by(self) -> i32 {
        match self {
            Sport::Hockey => 3,
            Sport::Baseball => 5,
            Sport::Basketball => 12,
            Sport::CollegeFootball | Sport::ProFootball => 17,
        }
    }

    /// Seconds left in the final period that count as late. Baseball is late by inning
    /// (see [`Game::baseball_late`]), so this is 0 there.
    pub fn late_secs(self) -> u32 {
        match self {
            Sport::Hockey => 10 * 60,
            Sport::Basketball => 5 * 60,
            Sport::CollegeFootball | Sport::ProFootball => 8 * 60,
            Sport::Baseball => 0,
        }
    }

    /// Clock prefix: `Q4`, `P3`, `OT`. Baseball: the inning number (`7`, `10`); the half is
    /// drawn separately (see [`BaseballState::half`]).
    pub fn period_label(self, period: u8) -> String {
        let n = self.periods();
        if self == Sport::Baseball {
            return period.to_string();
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

/// One per-play win-probability point (e.g. CFBD `/metrics/wp`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinProbPoint {
    pub game_id: GameId,
    pub play_id: String,
    pub play_number: u32,
    pub home: f32,
}

/// Regular season or postseason, when a feed says (CFBD pregame rows carry `seasonType`; ESPN
/// scoreboards carry `season.type`). Drives the director's playoff multiplier.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SeasonType {
    Regular,
    Postseason,
}

impl SeasonType {
    /// Parse a feed label ("regular", "postseason", "post"). Anything else is unknown.
    pub fn from_label(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "regular" => Some(SeasonType::Regular),
            "postseason" | "post" | "playoffs" | "playoff" => Some(SeasonType::Postseason),
            _ => None,
        }
    }
}

/// Pregame expectation for a game (CFBD `/metrics/wp/pregame`).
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
    /// Regular season or postseason, when the scoreboard says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season_type: Option<SeasonType>,
}

impl Game {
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

    /// Short matchup label like "CWT–IWS" (away first).
    pub fn matchup(&self) -> String {
        format!("{}–{}", self.away.abbr, self.home.abbr)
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
}

#[cfg(test)]
mod tests {
    use super::test_support::*;
    use super::*;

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
