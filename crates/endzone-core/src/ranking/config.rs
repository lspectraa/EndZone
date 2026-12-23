//! Every number the ranking uses (spec sections 4 to 7), read from `ranking.json`.
//!
//! Tune the ranking by editing that file. A missing, misspelled or unknown key fails the config
//! tests. One of them pins the spec's numbers, so a retune changes that test too.
//!
//! ADR-017: the file is built into the app, so a change ships with the next build. See
//! docs/adrs/017-top-game-ranking.md.

use super::{SpecialEvent, SportId, Stage};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::LazyLock;

static SHIPPED: LazyLock<RankingConfig> = LazyLock::new(|| {
    serde_json::from_str(include_str!("ranking.json")).expect("ranking.json is tested")
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RankingConfig {
    /// Seconds between two passes of the global layer (the spec says 15 to 30).
    pub refresh_secs: u64,
    /// How many of the best games overall are candidates, besides the user's own.
    pub candidate_limit: usize,
    pub weights: WeightTable,
    pub excitement: ExcitementConfig,
    pub stakes: StakesConfig,
    pub freshness: FreshnessConfig,
    pub personal: PersonalConfig,
    pub diversity: DiversityConfig,
    pub sports: SportTable,
}

impl Default for RankingConfig {
    /// The shipped `ranking.json`.
    fn default() -> Self {
        SHIPPED.clone()
    }
}

/// Spec 4: how much each part counts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WeightTable {
    /// Live games and finals.
    pub default: Weights,
    /// Upcoming games have no excitement, so its share goes to the other two.
    pub upcoming: Weights,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Weights {
    pub excitement: f64,
    pub stakes: f64,
    pub freshness: f64,
}

/// Spec 5.1: `min(max, closeness * (base + progress * P^2) + event bonus)`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExcitementConfig {
    pub base: f64,
    pub progress: f64,
    /// P in overtime, and the most it can be.
    pub overtime_progress: f64,
    /// The most the special events can add together.
    pub event_bonus_cap: f64,
    pub max: f64,
}

/// Spec 5.2.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StakesConfig {
    pub stage_weight: f64,
    pub quality_weight: f64,
    pub upset_weight: f64,
    /// An upset counts once the game is past this share of regulation.
    pub upset_after_progress: f64,
    /// Rank strength of a team with no rank (0 to 1, 1 is the best team).
    pub unranked_norm: f64,
    /// Places in the poll. The last place sits just above `unranked_norm`.
    pub poll_size: u8,
    pub stages: StageTable,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StageTable {
    pub preseason: f64,
    pub regular: f64,
    pub playoff_implications: f64,
    pub postseason: f64,
    pub championship: f64,
}

impl StageTable {
    pub fn of(&self, stage: Stage) -> f64 {
        match stage {
            Stage::Preseason => self.preseason,
            Stage::Regular => self.regular,
            Stage::PlayoffImplications => self.playoff_implications,
            Stage::Postseason => self.postseason,
            Stage::Championship => self.championship,
        }
    }
}

/// Spec 5.3. Times are minutes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreshnessConfig {
    pub live: f64,
    /// Starting within `soon_min`.
    pub soon: f64,
    pub soon_min: f64,
    /// Where the straight line down from `soon` ends, at `later_min`.
    pub later: f64,
    pub later_min: f64,
    /// Starting later than that, or at an unknown time.
    pub beyond: f64,
    /// A game that just ended, fading by 1/e every `final_decay_min`.
    pub final_start: f64,
    pub final_decay_min: f64,
    /// A final counts as recent this long. After that it leaves the ranking.
    pub final_window_min: f64,
}

/// Spec 5.4. Times are minutes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PersonalConfig {
    pub followed_league: f64,
    /// Not added on top of `followed_league`.
    pub recent_league: f64,
    pub ignored_sport: f64,
    pub favorite_live: f64,
    pub favorite_upcoming: f64,
    pub favorite_upcoming_min: f64,
    pub favorite_final: f64,
    pub favorite_final_min: f64,
}

/// Spec 7.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiversityConfig {
    /// Games in a row from one league, in one phase, before the penalty starts.
    pub max_run: usize,
    /// How close another league's game must be to go first, per game past `max_run`: one step for
    /// the 4th in a row, two for the 5th.
    pub penalty: f64,
}

/// Spec 6, one entry per sport. A field per sport, so leaving one out is a load error.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SportTable {
    pub nfl: SportRules,
    pub cfb: SportRules,
    pub nba: SportRules,
    pub cbb: SportRules,
    pub soccer: SportRules,
    pub nhl: SportRules,
    pub mlb: SportRules,
    pub tennis: SportRules,
    pub other: SportRules,
}

impl SportTable {
    pub fn of(&self, sport: SportId) -> &SportRules {
        match sport {
            SportId::Nfl => &self.nfl,
            SportId::Cfb => &self.cfb,
            SportId::Nba => &self.nba,
            SportId::Cbb => &self.cbb,
            SportId::Soccer => &self.soccer,
            SportId::Nhl => &self.nhl,
            SportId::Mlb => &self.mlb,
            SportId::Tennis => &self.tennis,
            SportId::Other => &self.other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SportRules {
    /// Regulation in the sport's own unit: minutes, or outs for baseball. `null` when each match
    /// says (tennis sets or games).
    pub total_regulation: Option<f64>,
    /// The score gap that is no longer close (sigma): closeness is down to 1/e here.
    pub close_margin: f64,
    /// What each special event adds. An event that is not listed adds nothing.
    pub event_bonus: BTreeMap<SpecialEvent, f64>,
    /// Words in the board's headline that name the title round. Only a postseason game is
    /// checked.
    pub title_round: Vec<String>,
}
