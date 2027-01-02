//! Data adapters: describe HTTP requests and parse responses into core models.
//!
//! The core performs no I/O. The shell executes [`HttpRequest`]s and passes bodies back. Tests
//! parse recorded/synthetic fixtures with fictional names — never live endpoints.

pub mod budget;
pub mod espn;
pub mod parse;
pub mod slate;

use crate::bracket::BracketSpot;
use crate::detail::GameDetail;
use crate::http::HttpRequest;
use crate::model::{Board, CatalogTeam, Game, Pregame, Situation, Skaters, Sport, WinProbPoint};
use crate::playoffs::{PlayoffAnswer, PlayoffRead};
use serde::{Deserialize, Serialize};

pub use crate::model::Play;

#[derive(Debug, thiserror::Error)]
pub enum DataError {
    #[error("could not parse {what}: {source}")]
    Json {
        what: &'static str,
        #[source]
        source: serde_json::Error,
    },
    #[error("unexpected response shape: {0}")]
    Shape(String),
}

impl DataError {
    pub(crate) fn json(what: &'static str) -> impl FnOnce(serde_json::Error) -> DataError {
        move |source| DataError::Json { what, source }
    }

    /// The body stopped early or was not JSON. A field with the wrong type is a real parse error.
    pub(crate) fn incomplete_json(&self) -> bool {
        let DataError::Json { source, .. } = self else {
            return false;
        };
        source.is_eof()
            || matches!(
                source.classify(),
                serde_json::error::Category::Eof | serde_json::error::Category::Syntax
            )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdapterKind {
    /// ESPN site API — the only live feed. Opt-in, off by default, personal use only.
    Espn,
}

impl AdapterKind {
    pub fn label(self) -> &'static str {
        match self {
            AdapterKind::Espn => "ESPN site API (personal use only)",
        }
    }
}

/// Which slate to fetch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlateQuery {
    pub year: u16,
    pub week: Option<u8>,
    /// `YYYYMMDD` (ESPN scoreboard `dates=`).
    pub date: Option<String>,
}

/// Result of parsing a play-by-play response.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlaysUpdate {
    pub plays: Vec<Play>,
    pub win_probs: Vec<WinProbPoint>,
    /// Current situation if the play feed carries it (fresher than the scoreboard).
    pub situation: Option<Situation>,
    /// Hockey: who is on the ice.
    pub skaters: Option<Skaters>,
    /// Richer summary stats. The director does not read this.
    pub detail: Option<GameDetail>,
}

/// A source of live game data.
pub trait DataAdapter: Send + Sync {
    fn kind(&self) -> AdapterKind;

    /// Whether the adapter can run (e.g. ESPN needs the personal-use notice acknowledged).
    fn is_configured(&self) -> bool;

    /// One call that covers every game on the adapter's built-in board.
    fn scoreboard_request(&self, q: &SlateQuery) -> HttpRequest;

    /// Every scoreboard to poll: one call per board, each tagged so the games can be scored
    /// on that sport's clock.
    fn scoreboard_requests(&self, q: &SlateQuery) -> Vec<(Board, HttpRequest)>;

    fn parse_scoreboard(&self, body: &str) -> Result<Vec<Game>, DataError>;

    /// Parse a scoreboard that was requested for `sport`. The default ignores the tag.
    fn parse_scoreboard_for(&self, body: &str, sport: Sport) -> Result<Vec<Game>, DataError> {
        let _ = sport;
        self.parse_scoreboard(body)
    }

    /// Play-by-play for one game (only polled for high-leverage games, see [`budget`]).
    fn plays_request(&self, game_id: &str) -> Option<HttpRequest>;

    /// Play-by-play when the game's sport is known. Football's has the drives, and hockey's says
    /// who is on the ice. The others skip it: the scoreboard is enough to feature a game.
    fn plays_request_for(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        let _ = sport;
        self.plays_request(game_id)
    }

    /// Summary stats for a game that is not already covered by play-by-play.
    /// Football and hockey reuse [`Self::plays_request_for`]. The default is no extra call.
    fn detail_request_for(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        let _ = (game_id, sport);
        None
    }

    fn parse_plays(&self, game_id: &str, body: &str) -> Result<PlaysUpdate, DataError>;

    /// [`Self::parse_plays`] for a game whose sport the caller already knows.
    fn parse_plays_for(
        &self,
        game_id: &str,
        sport: Sport,
        body: &str,
    ) -> Result<PlaysUpdate, DataError> {
        let _ = sport;
        self.parse_plays(game_id, body)
    }

    /// The small body that says whether a hockey game has a power play (ez-059), when it is a
    /// separate call. The default has none.
    fn power_play_request(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        let _ = (game_id, sport);
        None
    }

    fn parse_power_play(&self, body: &str) -> Option<bool> {
        let _ = body;
        None
    }

    /// The body that says where a tournament game is in its bracket (ez-090). The default has none,
    /// and the bracket is worked out from the seeds.
    fn bracket_request(&self, game_id: &str, sport: Sport) -> Option<HttpRequest> {
        let _ = (game_id, sport);
        None
    }

    fn parse_bracket_spot(&self, body: &str) -> Option<BracketSpot> {
        let _ = body;
        None
    }

    /// What a playoff bracket the user opened is drawn from (ez-091). The default has none.
    fn playoff_request(&self, sport: Sport, read: &PlayoffRead) -> Option<HttpRequest> {
        let _ = (sport, read);
        None
    }

    fn parse_playoffs(
        &self,
        sport: Sport,
        read: &PlayoffRead,
        body: &str,
    ) -> Result<PlayoffAnswer, DataError> {
        let _ = (sport, read, body);
        Err(DataError::Shape("no playoffs".into()))
    }

    /// Per-play win probability, when it is a separate call.
    fn win_prob_request(&self, game_id: &str) -> Option<HttpRequest>;
    fn parse_win_prob(&self, game_id: &str, body: &str) -> Result<Vec<WinProbPoint>, DataError>;

    /// Pregame win probability / spread for upset detection.
    fn pregame_request(&self, q: &SlateQuery) -> Option<HttpRequest>;
    fn parse_pregame(&self, body: &str) -> Result<Vec<Pregame>, DataError>;

    /// Requests that find scoreboard paths for sports the user favorited.
    /// A failure here does not stop the scoreboard.
    fn take_discovery(&mut self, now: crate::model::Millis) -> Vec<HttpRequest> {
        let _ = now;
        Vec::new()
    }

    /// Read one discovery response. True when a new scoreboard path was learned.
    fn learn_discovery(&mut self, url: &str, body: &str) -> bool {
        let _ = (url, body);
        false
    }

    /// One discovery request failed. The next poll can try a later step.
    fn discovery_failed(&mut self, now: crate::model::Millis) {
        let _ = now;
    }

    /// League team lists, once per sport. These are not the day's games: a team with no
    /// game on this date is still in the list so it can be starred.
    fn take_roster(&mut self, now: crate::model::Millis) -> Vec<(Sport, crate::http::HttpRequest)> {
        let _ = now;
        Vec::new()
    }

    /// Read one team-list response. True when the list was stored.
    fn learn_roster(&mut self, sport: Sport, body: &str) -> bool {
        let _ = (sport, body);
        false
    }

    /// One team-list request failed. The next poll can try again later.
    fn roster_failed(&mut self, sport: Sport, now: crate::model::Millis) {
        let _ = (sport, now);
    }

    /// Every team learned from the league lists.
    fn catalog(&self) -> Vec<CatalogTeam> {
        Vec::new()
    }

    /// How many teams [`Self::catalog`] holds, without copying them. It only grows as lists
    /// arrive, so the shell can tell when to read the lists again.
    fn catalog_len(&self) -> usize {
        self.catalog().len()
    }

    /// The league mark a scoreboard for `sport` carries, for sport-level news thumbnails
    /// (ez-012). None when the feed sends no mark. The default sends none.
    fn parse_league_mark(&self, body: &str, sport: Sport) -> Option<crate::model::LeagueMark> {
        let _ = (body, sport);
        None
    }
}
