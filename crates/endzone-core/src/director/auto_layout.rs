//! The Auto layout style: an equal grid, a main tile plus the rest (1 + n), or one game (Focus).
//!
//! The desktop UI sizes Auto by how many games are on (`src/lib/slots.ts` `autoBoard`: live,
//! likely break and final tiles count; commercials only fill spare slots; halftime,
//! intermission and delay stay off). This module decides the *shape* from the director's scores,
//! and the UI picks the layout of that shape for the count:
//!
//! | games on | [`AutoStyle::MainPlus`] | [`AutoStyle::Grid`] |
//! |----------|-------------------------|---------------------|
//! | 1        | Focus                   | Focus               |
//! | 2        | Side by side            | Side by side        |
//! | 3 – 4    | 1 + 3                   | Quad                |
//! | 5 – 6    | 1 + 5                   | Six                 |
//! | 7 – 8    | 1 + 7                   | Eight               |
//!
//! Two games on use 1 + 3 or Quad when a third game in a commercial needs a slot, and 1 + 3 while
//! one of them is pinned (ez-083).
//!
//! **The rule.** The games in play are the tiles with a stream whose break state is live or
//! likely break and that have a row on the director rail. A stream with commercial detection off
//! (`breaks_off`) or a linear channel is never in a commercial
//! ([`crate::engine::TileView::layout_state`]). Their scores are the rail's
//! FeatureScores ([`super::TileScore::score`], rounded to 0.1, without the featured tile's
//! stickiness). One game *stands out* when its score leads the runner-up by **more than** the
//! director's switch margin ([`super::config::HysteresisConfig::margin`], Settings → "Switch
//! margin", `directorMargin`). A standout gets 1 + n. Otherwise the scores are similar and Auto
//! uses the equal grid:
//!
//! - every score within the margin of every other → grid;
//! - two or more close leaders and a laggard (no single standout) → grid;
//! - a lead exactly equal to the margin, or a tie → grid (similar);
//! - fewer than two scored games in play (one live game beside finals, every game in commercial,
//!   streams with no matched game yet) → 1 + n, the old Auto: there is nothing to compare, and
//!   the director's pick stays large.
//!
//! Scores and the margin are compared in tenths (integers), the rail's own precision, so float
//! noise in two rounded values can't decide it.
//!
//! **Pin (ez-050).** While the pinned game is live, Auto stays on 1 + n so that game keeps the
//! main tile. A pinned game on a commercial, halftime, intermission, or delay does not force
//! 1 + n: Auto uses the usual score rule until that game is back. A pinned final does not
//! hold 1 + n. One game on is still Focus.
//! A layout the user picked by hand is unchanged.
//!
//! **Focus (ez-080).** With two or more scored games in play, Auto shows the featured game alone
//! ([`AutoStyle::Focus`]) for one of two reasons:
//!
//! - *a standout*: its score leads every other game in play by more than the switch margin plus
//!   [`AutoFocusConfig::enter_lead`], and is at least [`AutoFocusConfig::min_score`];
//! - *a big moment coming up*: the director marks its row [`super::TileScore::moment_next`].
//!
//! Only the featured game, so the picture and the audio stay on one game. A standout the director
//! has not cut to yet waits for that cut. A game with a big moment of its own coming up is never
//! hidden: with one of those elsewhere there is no Focus. A final is not hidden either, because its
//! countdown has to be seen (ADR-016). A pin, on any game and in any state, rules Focus out, and so
//! does turning the director off.
//!
//! - **In:** on the tick for a big moment, and for a standout when the director cuts to it. A
//!   featured game that becomes a standout has to stay one for the settle time.
//! - **Out:** when neither reason has held for the settle time, and after
//!   [`AutoFocusConfig::hold_ms`] at the earliest. A standout stays one down to
//!   [`AutoFocusConfig::exit_lead`], and a big moment lasts through the director's hold on it. A
//!   pin, the director turned off, a stream added to the board, the feature moving to a game with
//!   no reason of its own, and the game going off the air all end it on the tick.
//!   A big moment coming up in another game ends it in time for that play, before the settle time
//!   and the hold are over if need be (ez-082).
//! - **Not now:** in the last ten seconds before that moment's play, and while it is on, the layout
//!   stays as it is ([`super::TileScore::moment_play_at`], ez-082).
//! - **Between:** the usual layout stays for [`AutoFocusConfig::rest_ms`] before the next Focus. A
//!   cut from one game in Focus to another with a reason of its own does not change the layout.
//!
//! The usual rule runs on underneath, so the layout Focus gives way to is the one Auto would have
//! had anyway.
//!
//! **Settle.** A new style, and a game leaving the grid (a commercial, while the featured game
//! stays the same), shows only after it has been wanted for [`AutoLayoutConfig::settle_ms`].
//! Pinning, unpinning, or the pinned game entering or leaving a break applies on that tick.
//! A game that comes back, including a manual "It's back", joins the grid on that tick so it
//! does not drop out of the layout or leave a headline filler in its place. A change of the
//! featured game applies the layout on the same tick, so the picture and the audio move
//! together. Adding or removing a stream applies at once (the board itself changed). Pure and
//! deterministic, on the engine clock.

use super::config::{
    AutoFocusConfig, AutoLayoutConfig, BigMomentConfig, DirectorConfig, MultiplierConfig,
};
use super::{ContentType, Reason, TileScore};
use crate::engine::UiSnapshot;
use crate::model::{BreakState, Millis};
use serde::{Deserialize, Serialize};

/// The shape Auto uses for the games on.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoStyle {
    /// A main tile plus the rest: Focus, 1 + 3, 1 + 5, 1 + 7.
    #[default]
    MainPlus,
    /// Equal tiles: Quad, Six, Eight.
    Grid,
    /// The featured game alone, however many are on (ez-080).
    Focus,
}

/// Score or margin in tenths of a point. Non-finite or negative margins count as 0.
fn tenths(v: f32) -> i64 {
    if v.is_finite() {
        (f64::from(v) * 10.0).round() as i64
    } else {
        0
    }
}

/// The style for these director scores and switch margin (see the module docs).
pub fn style_for(scores: &[f32], margin: f32) -> AutoStyle {
    let mut t: Vec<i64> = scores
        .iter()
        .filter(|s| s.is_finite())
        .map(|s| tenths(*s))
        .collect();
    if t.len() < 2 {
        return AutoStyle::MainPlus;
    }
    t.sort_unstable_by(|a, b| b.cmp(a));
    let lead = t[0] - t[1];
    let margin = if margin.is_infinite() && margin > 0.0 {
        i64::MAX
    } else {
        tenths(margin).max(0)
    };
    if lead > margin {
        AutoStyle::MainPlus
    } else {
        AutoStyle::Grid
    }
}

/// Tiles in play on this snapshot, in tile order, with their rail score when they have one.
pub fn in_play(snap: &UiSnapshot) -> Vec<(u8, Option<f32>)> {
    let mut out: Vec<(u8, Option<f32>)> = snap
        .tiles
        .iter()
        .filter(|t| t.source.is_some())
        // A stream with commercial detection off, or a linear channel, is never in a commercial.
        .filter(|t| matches!(t.layout_state(), BreakState::Live | BreakState::LikelyBreak))
        .map(|t| {
            let score = snap
                .scores
                .iter()
                .find(|r| r.tile == t.index)
                .map(|r| r.score);
            (t.index, score)
        })
        .collect();
    out.sort_by_key(|(tile, _)| *tile);
    out
}

/// The user's multiplier on the top game in play (ez-085). A lead is measured against it, so
/// raising every game alike does not make a standout of one.
fn leader_multiplier(snap: &UiSnapshot) -> f32 {
    let playing = in_play(snap);
    snap.scores
        .iter()
        .filter(|r| playing.iter().any(|(tile, _)| *tile == r.tile))
        .max_by(|a, b| a.score.total_cmp(&b.score))
        .map_or(MultiplierConfig::NEUTRAL, |r| r.breakdown.user_multiplier)
}

/// What Auto should draw: the shape, and the tiles that size the named layout.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutoLayoutPick {
    pub style: AutoStyle,
    /// Tile indexes that count toward the layout (live, likely break, final), after the wait.
    /// A game that just became live is already in this set.
    pub on: Vec<u8>,
}

/// The style and sizing set currently on screen.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Shown {
    style: AutoStyle,
    on: Vec<u8>,
    /// Every tile that has a stream. A change here is a stream added or removed.
    board: Vec<u8>,
    /// The featured game when this layout was shown. A change moves the layout with the audio.
    featured: Option<u8>,
    /// The pinned game when this layout was shown. A pin change applies at once (ez-050).
    pinned: Option<u8>,
    /// Whether that pin was live and holding Auto on 1 + n.
    pin_holds: bool,
}

/// A pin forces 1 + n only while that game is live (ez-050).
fn pin_holds_main_plus(snap: &UiSnapshot) -> bool {
    let Some(pin) = snap.pinned else {
        return false;
    };
    snap.tiles.iter().any(|tile| {
        if tile.index != pin {
            return false;
        }
        // Halftime stays a break even when commercial detection is off (ez-050).
        if tile.brk.halftime
            || matches!(
                tile.brk.state,
                BreakState::Halftime
                    | BreakState::Intermission
                    | BreakState::Delay
                    | BreakState::Final
            )
        {
            return false;
        }
        matches!(
            tile.layout_state(),
            BreakState::Live | BreakState::LikelyBreak
        )
    })
}

/// Why the featured game could be on screen alone right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FocusCase {
    tile: u8,
    /// Its picture is the game, not a likely break, and there is another scored game in play.
    ready: bool,
    /// It scores enough and leads by enough to start Focus.
    standout: bool,
    /// It still leads by enough to stay in Focus, or the others are all off the air for now.
    leads: bool,
    /// A big moment is coming up on it.
    moment: bool,
    /// Its play starts too soon for a new layout, or is on.
    close: bool,
    /// The director holds it for a big moment, until that has played out.
    playing_out: bool,
    /// Another game has to stay in view: a big moment coming up, or a final.
    shared: bool,
    /// Now is the time to bring that game back into view: its play starts soon, and not too soon.
    share_now: bool,
}

impl FocusCase {
    fn starts(&self) -> bool {
        self.ready && !self.shared && (self.moment || self.standout)
    }

    fn stays(&self) -> bool {
        !self.shared && (self.moment || self.playing_out || self.leads)
    }
}

/// What the featured game has going for it, or `None` when Focus is out of the question on this
/// tick (see the module docs).
fn focus_case(snap: &UiSnapshot, cfg: &DirectorConfig) -> Option<FocusCase> {
    let focus = &cfg.auto_layout.focus;
    let tile = snap.featured?;
    // ADR-010 / ez-080: Focus gives way to a pin (ez-050), and to the phone's own pins, which keep
    // their games in view. See docs/adr/ADR-010-featured-game-algorithm.md
    let kept = snap
        .slots
        .as_ref()
        .is_some_and(|s| s.pins.iter().any(|p| *p != tile));
    if !focus.enabled || !snap.director_on || snap.pinned.is_some() || kept {
        return None;
    }
    let playing: Vec<u8> = in_play(snap).into_iter().map(|(tile, _)| tile).collect();
    if !playing.contains(&tile) {
        return None;
    }
    let live = snap
        .tiles
        .iter()
        .any(|t| t.index == tile && t.layout_state() == BreakState::Live);
    let own = snap.scores.iter().find(|r| r.tile == tile)?;
    // A second stream of the same game is not another game.
    let others: Vec<&TileScore> = snap
        .scores
        .iter()
        .filter(|r| playing.contains(&r.tile) && r.game_id != own.game_id)
        .collect();
    let lead = others
        .iter()
        .map(|r| tenths(on_live_picture(r)))
        .max()
        .map(|best| tenths(own.score) - best);
    // ADR-010 / ez-085: the points below are for a game at 1x. The user's multiplier scales them
    // with the score. See docs/adr/ADR-010-featured-game-algorithm.md
    let points = |p: f32| tenths(p * own.breakdown.user_multiplier).max(0);
    let margin = points(cfg.hysteresis.margin);
    let past = |lead: f32| margin + points(lead);
    let final_on = snap
        .tiles
        .iter()
        .any(|t| t.source.is_some() && t.brk.state == BreakState::Final);
    Some(FocusCase {
        tile,
        ready: live && lead.is_some(),
        standout: !own.garbage
            && tenths(own.score) >= points(focus.min_score)
            && lead.is_some_and(|l| l > past(focus.enter_lead)),
        leads: lead.is_none_or(|l| l > past(focus.exit_lead)),
        moment: own.moment_next,
        close: own
            .moment_play_at
            .is_some_and(|at| at < snap.now + BigMomentConfig::MIN_LEAD_MS),
        playing_out: own.reason == Reason::BigMoment,
        shared: final_on || others.iter().any(|r| r.moment_next),
        share_now: others.iter().filter_map(|r| r.moment_play_at).any(|at| {
            let ahead = at.saturating_sub(snap.now);
            (BigMomentConfig::MIN_LEAD_MS..=cfg.big_moment.lead_ms()).contains(&ahead)
        }),
    })
}

/// A stream nobody decodes scores less because its picture is unknown. That discount must not make
/// the featured game a standout, least of all on the phone, where most games are off screen.
fn on_live_picture(row: &TileScore) -> f32 {
    if row.content == ContentType::Unknown {
        row.breakdown.with_content(1.0)
    } else {
        row.score
    }
}

/// When Focus starts and ends.
#[derive(Debug, Clone, Default)]
struct FocusGate {
    /// The game on screen alone, and since when.
    on: Option<(u8, Millis)>,
    /// The featured game has been a standout since this time.
    standing_out: Option<(u8, Millis)>,
    /// The game in Focus has had no reason for it since this time.
    ending: Option<Millis>,
    /// When the last Focus ended.
    ended: Option<Millis>,
}

impl FocusGate {
    /// Whether the featured game is on screen alone. `cut`: the feature moved on this tick.
    fn tick(
        &mut self,
        now: Millis,
        case: Option<FocusCase>,
        cut: bool,
        settle: u64,
        cfg: &AutoFocusConfig,
    ) -> bool {
        let Some(case) = case else {
            self.end(now);
            self.standing_out = None;
            return false;
        };
        self.standing_out = match self.standing_out {
            _ if !case.standout => None,
            Some((tile, since)) if tile == case.tile => Some((tile, since)),
            _ => Some((case.tile, now)),
        };
        if let Some((_, since)) = self.on.filter(|(tile, _)| *tile == case.tile) {
            if case.stays() {
                self.ending = None;
                return true;
            }
            let ending = *self.ending.get_or_insert(now);
            let over =
                now.saturating_sub(ending) >= settle && now.saturating_sub(since) >= cfg.hold_ms;
            if over || case.share_now {
                self.end(now);
            }
            return self.on.is_some();
        }
        let led = self
            .standing_out
            .is_some_and(|(_, since)| cut || now.saturating_sub(since) >= settle);
        let rested = self
            .ended
            .is_none_or(|at| now.saturating_sub(at) >= cfg.rest_ms);
        // Focus on another game goes straight over to this one: the layout stays the same.
        let may_change = self.on.is_some() || (rested && !case.close);
        if case.starts() && (case.moment || led) && may_change {
            self.on = Some((case.tile, now));
            self.ending = None;
        } else {
            self.end(now);
        }
        self.on.is_some()
    }

    fn end(&mut self, now: Millis) {
        if self.on.take().is_some() {
            self.ended = Some(now);
        }
        self.ending = None;
    }
}

/// Per-engine state for the settle time and Focus.
#[derive(Debug, Clone, Default)]
pub struct AutoLayout {
    shown: Option<Shown>,
    /// A different style or sizing set, wanted since this time, for the same streams.
    pending: Option<(AutoStyle, Vec<u8>, Millis)>,
    focus: FocusGate,
}

/// Tiles that have a stream, in tile order.
fn board_of(snap: &UiSnapshot) -> Vec<u8> {
    let mut tiles: Vec<u8> = snap
        .tiles
        .iter()
        .filter(|t| t.source.is_some())
        .map(|t| t.index)
        .collect();
    tiles.sort_unstable();
    tiles
}

/// Tiles that size Auto's grid. The same rule as the UI's `autoPresence` === `on`: live, likely
/// break, and final. A commercial, halftime, intermission, or delay does not, even when the
/// tile is pinned (a pin fills a spare slot in the UI). A stream with commercial detection off,
/// or a linear channel, is already live via [`crate::engine::TileView::layout_state`].
fn sizing_on(snap: &UiSnapshot) -> Vec<u8> {
    let mut tiles: Vec<u8> = snap
        .tiles
        .iter()
        .filter(|t| t.source.is_some())
        .filter(|t| {
            matches!(
                t.layout_state(),
                BreakState::Live | BreakState::LikelyBreak | BreakState::Final
            )
        })
        .map(|t| t.index)
        .collect();
    tiles.sort_unstable();
    tiles
}

impl AutoLayout {
    fn show(
        &mut self,
        style: AutoStyle,
        on: Vec<u8>,
        board: Vec<u8>,
        featured: Option<u8>,
        pinned: Option<u8>,
        pin_holds: bool,
    ) -> AutoLayoutPick {
        self.shown = Some(Shown {
            style,
            on: on.clone(),
            board,
            featured,
            pinned,
            pin_holds,
        });
        self.pending = None;
        AutoLayoutPick { style, on }
    }

    /// The style and the tiles that size the grid for this snapshot.
    pub fn tick(&mut self, snap: &UiSnapshot, cfg: &DirectorConfig) -> AutoLayoutPick {
        let cut = self
            .shown
            .as_ref()
            .is_none_or(|s| s.featured != snap.featured);
        let added = self
            .shown
            .as_ref()
            .is_some_and(|s| board_of(snap).iter().any(|t| !s.board.contains(t)));
        let mut pick = self.usual(snap, cfg);
        let settle = AutoLayoutConfig::SETTLE.clamp(cfg.auto_layout.settle_ms);
        let case = focus_case(snap, cfg).filter(|_| !added);
        let focus = &cfg.auto_layout.focus;
        if self.focus.tick(snap.now, case, cut, settle, focus) {
            pick.style = AutoStyle::Focus;
        }
        pick
    }

    /// The grid or 1 + n, by the scores and the pin.
    fn usual(&mut self, snap: &UiSnapshot, cfg: &DirectorConfig) -> AutoLayoutPick {
        let board = board_of(snap);
        let want_on = sizing_on(snap);
        let scores: Vec<f32> = in_play(snap).iter().filter_map(|(_, s)| *s).collect();
        // ADR-010 / ez-050: a live pinned game keeps Auto on 1 + n. See docs/adr/ADR-010-featured-game-algorithm.md
        let pin_holds = pin_holds_main_plus(snap);
        let want_style = if pin_holds {
            AutoStyle::MainPlus
        } else {
            style_for(&scores, cfg.hysteresis.margin * leader_multiplier(snap))
        };
        let settle = AutoLayoutConfig::SETTLE.clamp(cfg.auto_layout.settle_ms);
        let now = snap.now;
        let featured = snap.featured;
        let pinned = snap.pinned;
        let same_board = self.shown.as_ref().is_some_and(|s| s.board == board);
        let featured_moved = self.shown.as_ref().is_some_and(|s| s.featured != featured);
        let pinned_moved = self
            .shown
            .as_ref()
            .is_some_and(|s| s.pinned != pinned || s.pin_holds != pin_holds);
        // A stream was added or removed, the director switched games, or a pin changed:
        // the layout applies on this tick so the picture changes with the audio.
        if !same_board || featured_moved || pinned_moved {
            return self.show(want_style, want_on, board, featured, pinned, pin_holds);
        }
        let (style_now, on_now) = {
            let shown = self
                .shown
                .as_ref()
                .expect("same board means a layout is already showing");
            (shown.style, shown.on.clone())
        };
        // A game that is live now joins immediately. Removals stay until the wait ends, so a
        // commercial does not shrink the grid, and "It's back" does not drop the tile.
        let mut showing = on_now.clone();
        for tile in &want_on {
            if !showing.contains(tile) {
                showing.push(*tile);
            }
        }
        showing.sort_unstable();
        if style_now == want_style && showing == want_on {
            let shown = self.shown.as_mut().expect("shown");
            shown.on = showing.clone();
            shown.featured = featured;
            shown.pinned = pinned;
            shown.pin_holds = pin_holds;
            self.pending = None;
            return AutoLayoutPick {
                style: style_now,
                on: showing,
            };
        }
        let since = match &self.pending {
            Some((style, on, since)) if *style == want_style && *on == want_on => *since,
            _ => now,
        };
        if now.saturating_sub(since) >= settle {
            return self.show(want_style, want_on, board, featured, pinned, pin_holds);
        }
        self.pending = Some((want_style, want_on, since));
        let shown = self.shown.as_mut().expect("shown");
        shown.on = showing.clone();
        shown.featured = featured;
        shown.pinned = pinned;
        shown.pin_holds = pin_holds;
        AutoLayoutPick {
            style: style_now,
            on: showing,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::director::config::HysteresisConfig;
    use crate::director::slots::{input_from_snapshot, SlotPhase};

    const M: f32 = 12.0;

    #[test]
    fn similar_scores_use_the_grid() {
        // Every score within the margin of every other.
        assert_eq!(style_for(&[60.0, 55.0, 52.0, 50.0], M), AutoStyle::Grid);
        assert_eq!(style_for(&[40.0, 39.9], M), AutoStyle::Grid);
    }

    #[test]
    fn one_standout_uses_main_plus() {
        assert_eq!(style_for(&[80.0, 60.0, 58.0], M), AutoStyle::MainPlus);
        assert_eq!(style_for(&[30.0, 97.8, 46.2, 65.4], M), AutoStyle::MainPlus);
        // The order of the rail doesn't matter, only the lead over the runner-up.
        assert_eq!(style_for(&[58.0, 80.0, 60.0], M), AutoStyle::MainPlus);
    }

    #[test]
    fn exactly_on_the_margin_and_ties_are_similar() {
        assert_eq!(
            style_for(&[62.0, 50.0], M),
            AutoStyle::Grid,
            "lead == margin"
        );
        assert_eq!(
            style_for(&[62.1, 50.0], M),
            AutoStyle::MainPlus,
            "lead > margin"
        );
        assert_eq!(
            style_for(&[50.0, 50.0, 10.0], M),
            AutoStyle::Grid,
            "tie at the top"
        );
        // Rounded rail values whose f32 difference is not exactly 12: tenths decide.
        assert_eq!(style_for(&[65.7, 53.7], M), AutoStyle::Grid);
        assert_eq!(style_for(&[75.6, 63.6], M), AutoStyle::Grid);
        assert_eq!(style_for(&[75.6, 63.5], M), AutoStyle::MainPlus);
    }

    #[test]
    fn close_leaders_and_a_laggard_have_no_standout() {
        // Not every score is within the margin, but no single game leads the rest by more than
        // it: the grid, so neither close leader is picked as the main tile.
        assert_eq!(style_for(&[50.0, 45.0, 20.0], M), AutoStyle::Grid);
    }

    #[test]
    fn fewer_than_two_scored_games_keep_main_plus() {
        assert_eq!(style_for(&[], M), AutoStyle::MainPlus);
        assert_eq!(style_for(&[44.0], M), AutoStyle::MainPlus);
        assert_eq!(style_for(&[44.0, f32::NAN], M), AutoStyle::MainPlus);
    }

    #[test]
    fn the_switch_margin_setting_decides() {
        let s = [70.0, 60.0, 30.0];
        assert_eq!(style_for(&s, 12.0), AutoStyle::Grid);
        assert_eq!(style_for(&s, 9.9), AutoStyle::MainPlus);
        assert_eq!(style_for(&s, 0.0), AutoStyle::MainPlus);
        assert_eq!(style_for(&s, 40.0), AutoStyle::Grid);
        // A tie stays similar even with no margin; nonsense margins count as 0 or "never".
        assert_eq!(style_for(&[50.0, 50.0], 0.0), AutoStyle::Grid);
        assert_eq!(style_for(&s, -5.0), AutoStyle::MainPlus);
        assert_eq!(style_for(&s, f32::INFINITY), AutoStyle::Grid);
        assert_eq!(style_for(&s, f32::NAN), AutoStyle::MainPlus);
    }

    fn cfg(margin: f32, settle_ms: u64) -> DirectorConfig {
        DirectorConfig {
            hysteresis: HysteresisConfig {
                margin,
                ..Default::default()
            },
            auto_layout: AutoLayoutConfig {
                settle_ms,
                ..Default::default()
            },
            ..Default::default()
        }
    }

    /// A snapshot with streams on `tiles` in the given states and rail scores.
    pub(crate) fn snap(now: Millis, tiles: &[(u8, BreakState, Option<f32>)]) -> UiSnapshot {
        use crate::breaks::TileBreakView;
        use crate::director::{ContentType, FeatureBreakdown, Reason, TileScore};
        use crate::engine::{EngineMode, PictureStatus, TileSource, TileView};
        use crate::model::{DetectionMode, SourceKind};
        let views = tiles
            .iter()
            .map(|(i, st, _)| {
                let mut brk = TileBreakView::on_air(DetectionMode::DataAndScorebug);
                brk.state = *st;
                TileView {
                    index: *i,
                    game_id: Some(format!("g{i}")),
                    featured: false,
                    audible: false,
                    pinned: false,
                    red_zone: false,
                    scoring_position: false,
                    brk,
                    source: Some(TileSource {
                        id: format!("s{i}"),
                        label: String::new(),
                        type_label: String::new(),
                        detail: String::new(),
                        kind: SourceKind::StreamUrl {
                            url: "https://stream.example.com/a.m3u8".into(),
                            headers: vec![],
                        },
                    }),
                    detection: DetectionMode::DataAndScorebug,
                    breaks_off: false,
                    linear: false,
                    delay_ms: 0,
                    delay_locked: false,
                    picture: PictureStatus::Off,
                    matched_by: None,
                    kept: false,
                    had_audio: false,
                    screen_clock: None,
                    closes_at: None,
                    close_total_ms: None,
                    sample_ms: 0,
                    opened_at: None,
                }
            })
            .collect();
        let scores = tiles
            .iter()
            .filter_map(|(i, st, score)| {
                Some(TileScore {
                    tile: *i,
                    game_id: format!("g{i}"),
                    matchup: String::new(),
                    score: (*score)?,
                    reason: Reason::BestAvailable,
                    reason_text: String::new(),
                    content: ContentType::LiveGameplay,
                    anticipation: false,
                    garbage: false,
                    excluded: *st != BreakState::Live,
                    break_state: *st,
                    breakdown: FeatureBreakdown::default(),
                    moment_next: false,
                    moment_play_at: None,
                })
            })
            .collect();
        UiSnapshot {
            now,
            mode: EngineMode::Replay,
            games: vec![],
            tiles: views,
            featured: None,
            pinned: None,
            director_on: true,
            audio_follow: true,
            audio_tile: None,
            caption: None,
            dwell: None,
            scores,
            toasts: vec![],
            news: vec![],
            news_rev: 0,
            detail_rev: 0,
            clips: vec![],
            data_status: None,
            slots: None,
            auto_style: AutoStyle::default(),
            auto_on: Vec::new(),
            league_marks: Vec::new(),
            news_teams: Vec::new(),
            moments: Vec::new(),
            day_summary: None,
            brackets: Vec::new(),
            playoffs: Vec::new(),
            removals: Vec::new(),
        }
    }

    #[test]
    fn games_in_play_skip_commercials_halftime_finals_and_empty_tiles() {
        let s = snap(
            0,
            &[
                (0, BreakState::Live, Some(50.0)),
                (1, BreakState::LikelyBreak, Some(45.0)),
                (2, BreakState::Break, Some(90.0)),
                (3, BreakState::Halftime, Some(90.0)),
                (4, BreakState::Final, Some(90.0)),
                (5, BreakState::Live, None),
            ],
        );
        assert_eq!(
            in_play(&s),
            vec![(0, Some(50.0)), (1, Some(45.0)), (5, None)]
        );
        // The commercial's 90 doesn't make the live games look small: they are close, so grid.
        assert_eq!(
            AutoLayout::default().tick(&s, &cfg(M, 0)).style,
            AutoStyle::Grid
        );
        let mut no_source = s.clone();
        no_source.tiles[0].source = None;
        assert_eq!(in_play(&no_source).len(), 2);
    }

    #[test]
    fn a_pinned_commercial_halftime_or_intermission_does_not_size_the_grid() {
        let mut s = snap(
            0,
            &[
                (0, BreakState::Break, Some(10.0)),
                (1, BreakState::Live, Some(40.0)),
                (2, BreakState::Halftime, Some(10.0)),
                (3, BreakState::Intermission, Some(10.0)),
                (4, BreakState::Delay, Some(10.0)),
            ],
        );
        s.tiles[0].pinned = true;
        s.tiles[2].pinned = true;
        s.tiles[3].pinned = true;
        s.tiles[4].pinned = true;
        let pick = AutoLayout::default().tick(&s, &cfg(12.0, 0));
        assert_eq!(pick.on, vec![1]);
        assert_eq!(pick.style, AutoStyle::MainPlus);
    }

    /// The engine never sends a commercial for a stream with commercial detection off or a
    /// linear channel. A snapshot that still has one (older, hand-built) follows the same rule in
    /// Auto and on the phone: it is live. Halftime and the final stay what they are.
    #[test]
    fn commercials_off_and_linear_tiles_are_never_a_commercial_in_the_layouts() {
        let mut s = snap(
            0,
            &[
                (0, BreakState::Break, Some(50.0)),
                (1, BreakState::Break, Some(48.0)),
                (2, BreakState::LikelyBreak, Some(46.0)),
                (3, BreakState::Break, Some(44.0)),
                (4, BreakState::Halftime, Some(42.0)),
                (5, BreakState::Final, Some(40.0)),
            ],
        );
        s.tiles[0].breaks_off = true;
        s.tiles[1].linear = true;
        s.tiles[2].breaks_off = true;
        s.tiles[4].breaks_off = true;
        s.tiles[5].linear = true;
        let states: Vec<BreakState> = s.tiles.iter().map(|t| t.layout_state()).collect();
        assert_eq!(
            states,
            vec![
                BreakState::Live,
                BreakState::Live,
                BreakState::Live,
                BreakState::Break,
                BreakState::Halftime,
                BreakState::Final,
            ]
        );
        assert_eq!(
            in_play(&s).iter().map(|(t, _)| *t).collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
        let phases: Vec<SlotPhase> = input_from_snapshot(&s, &Default::default())
            .candidates
            .iter()
            .map(|c| c.phase)
            .collect();
        assert_eq!(
            phases,
            vec![
                SlotPhase::Live,
                SlotPhase::Live,
                SlotPhase::Live,
                SlotPhase::Break,
                SlotPhase::Break,
                SlotPhase::Live,
            ]
        );
    }

    #[test]
    fn a_flicker_waits_for_the_settle_time_but_new_games_apply_at_once() {
        let c = cfg(M, 5_000);
        let mut a = AutoLayout::default();
        let close = |now| {
            snap(
                now,
                &[
                    (0, BreakState::Live, Some(60.0)),
                    (1, BreakState::Live, Some(55.0)),
                    (2, BreakState::Live, Some(52.0)),
                ],
            )
        };
        let apart = |now| {
            snap(
                now,
                &[
                    (0, BreakState::Live, Some(80.0)),
                    (1, BreakState::Live, Some(55.0)),
                    (2, BreakState::Live, Some(52.0)),
                ],
            )
        };
        assert_eq!(
            a.tick(&close(0), &c).style,
            AutoStyle::Grid,
            "first look applies"
        );
        assert_eq!(
            a.tick(&apart(1_000), &c).style,
            AutoStyle::Grid,
            "one tick is a flicker"
        );
        assert_eq!(a.tick(&close(2_000), &c).style, AutoStyle::Grid);
        assert_eq!(a.tick(&apart(3_000), &c).style, AutoStyle::Grid);
        assert_eq!(
            a.tick(&apart(7_000), &c).style,
            AutoStyle::Grid,
            "4 s wanted"
        );
        assert_eq!(
            a.tick(&apart(8_000), &c).style,
            AutoStyle::MainPlus,
            "5 s wanted"
        );
        // A game goes to commercial. The streams are the same, so this waits: the grid does not
        // drop that tile, or change shape, on the tick the break starts.
        let fewer_at = |now| {
            snap(
                now,
                &[
                    (0, BreakState::Break, Some(80.0)),
                    (1, BreakState::Live, Some(55.0)),
                    (2, BreakState::Live, Some(52.0)),
                ],
            )
        };
        let held = a.tick(&fewer_at(9_000), &c);
        assert_eq!(held.style, AutoStyle::MainPlus);
        assert_eq!(held.on, vec![0, 1, 2]);
        assert_eq!(
            a.tick(&fewer_at(13_000), &c).on,
            vec![0, 1, 2],
            "4 s of break"
        );
        let dropped = a.tick(&fewer_at(14_000), &c);
        assert_eq!(dropped.on, vec![1, 2], "5 s of break");
        assert_eq!(dropped.style, AutoStyle::Grid);
        // A stream leaving the board applies at once, wait or not.
        let mut gone = fewer_at(15_000);
        gone.tiles.retain(|t| t.index != 2);
        let removed = a.tick(&gone, &c);
        assert_eq!(removed.on, vec![1]);
        // No settle at all: every change applies on the tick it is wanted.
        let mut now = AutoLayout::default();
        assert_eq!(now.tick(&close(0), &cfg(M, 0)).style, AutoStyle::Grid);
        assert_eq!(now.tick(&apart(1), &cfg(M, 0)).style, AutoStyle::MainPlus);
        let broke = now.tick(&fewer_at(2), &cfg(M, 0));
        assert_eq!(broke.on, vec![1, 2]);
        assert_eq!(broke.style, AutoStyle::Grid);
    }

    #[test]
    fn a_featured_change_moves_the_layout_with_the_audio() {
        let c = cfg(M, 5_000);
        let mut a = AutoLayout::default();
        let close = |now, featured| {
            let mut s = snap(
                now,
                &[
                    (0, BreakState::Live, Some(60.0)),
                    (1, BreakState::Live, Some(55.0)),
                    (2, BreakState::Live, Some(52.0)),
                ],
            );
            s.featured = featured;
            s
        };
        let apart = |now, featured| {
            let mut s = snap(
                now,
                &[
                    (0, BreakState::Live, Some(80.0)),
                    (1, BreakState::Live, Some(55.0)),
                    (2, BreakState::Live, Some(52.0)),
                ],
            );
            s.featured = featured;
            s
        };
        assert_eq!(a.tick(&close(0, Some(0)), &c).style, AutoStyle::Grid);
        assert_eq!(
            a.tick(&apart(1_000, Some(0)), &c).style,
            AutoStyle::Grid,
            "the same featured game still waits"
        );
        let cut = a.tick(&apart(1_500, Some(1)), &c);
        assert_eq!(
            cut.style,
            AutoStyle::MainPlus,
            "a new featured game changes the layout on that tick"
        );
        assert_eq!(cut.on, vec![0, 1, 2]);
    }

    #[test]
    fn a_game_that_comes_back_joins_the_layout_at_once() {
        let c = cfg(M, 5_000);
        let mut a = AutoLayout::default();
        let start = snap(
            0,
            &[
                (0, BreakState::Live, Some(60.0)),
                (1, BreakState::Live, Some(55.0)),
                (2, BreakState::Break, Some(52.0)),
            ],
        );
        assert_eq!(a.tick(&start, &c).on, vec![0, 1]);
        // Manual "It's back", or the scorebug returning: the tile is live again.
        let back = snap(
            400,
            &[
                (0, BreakState::Live, Some(60.0)),
                (1, BreakState::Live, Some(55.0)),
                (2, BreakState::Live, Some(52.0)),
            ],
        );
        assert_eq!(
            a.tick(&back, &c).on,
            vec![0, 1, 2],
            "the returning game stays on the grid"
        );
        // Leaving still waits while the featured game stays the same.
        let gone = snap(
            800,
            &[
                (0, BreakState::Live, Some(60.0)),
                (1, BreakState::Live, Some(55.0)),
                (2, BreakState::Break, Some(52.0)),
            ],
        );
        assert_eq!(a.tick(&gone, &c).on, vec![0, 1, 2]);
        let later = snap(
            5_800,
            &[
                (0, BreakState::Live, Some(60.0)),
                (1, BreakState::Live, Some(55.0)),
                (2, BreakState::Break, Some(52.0)),
            ],
        );
        assert_eq!(a.tick(&later, &c).on, vec![0, 1]);
    }

    fn close_games(now: Millis, n: u8) -> UiSnapshot {
        let tiles: Vec<(u8, BreakState, Option<f32>)> = (0..n)
            .map(|i| (i, BreakState::Live, Some(50.0 + f32::from(i))))
            .collect();
        snap(now, &tiles)
    }

    #[test]
    fn a_pinned_game_keeps_auto_on_main_plus() {
        let c = cfg(M, 0);
        for n in [2_u8, 3, 4, 6] {
            let mut open = close_games(0, n);
            assert_eq!(
                AutoLayout::default().tick(&open, &c).style,
                AutoStyle::Grid,
                "{n} close games use the equal grid when nothing is pinned"
            );
            open.pinned = Some(0);
            open.featured = Some(0);
            open.tiles[0].pinned = true;
            assert_eq!(
                AutoLayout::default().tick(&open, &c).style,
                AutoStyle::MainPlus,
                "{n} games stay on 1 + n while a game is pinned"
            );
        }
        let mut one = close_games(0, 1);
        one.pinned = Some(0);
        assert_eq!(
            AutoLayout::default().tick(&one, &c).style,
            AutoStyle::MainPlus
        );
    }

    #[test]
    fn pinning_leaves_the_equal_grid_on_that_tick() {
        let c = cfg(M, 5_000);
        let mut a = AutoLayout::default();
        let mut open = close_games(0, 4);
        assert_eq!(a.tick(&open, &c).style, AutoStyle::Grid);
        open.now = 1_000;
        open.pinned = Some(1);
        open.featured = Some(1);
        open.tiles[1].pinned = true;
        assert_eq!(
            a.tick(&open, &c).style,
            AutoStyle::MainPlus,
            "a pin does not wait out the settle"
        );
        open.now = 2_000;
        open.pinned = None;
        open.tiles[1].pinned = false;
        assert_eq!(
            a.tick(&open, &c).style,
            AutoStyle::Grid,
            "unpinning returns to the score rule on that tick"
        );
    }

    #[test]
    fn a_pinned_game_on_a_break_uses_the_usual_auto_rule() {
        let c = cfg(M, 0);
        for state in [
            BreakState::Break,
            BreakState::Halftime,
            BreakState::Intermission,
            BreakState::Delay,
            BreakState::Final,
        ] {
            let mut board = snap(
                0,
                &[
                    (0, state, Some(51.0)),
                    (1, BreakState::Live, Some(50.0)),
                    (2, BreakState::Live, Some(52.0)),
                    (3, BreakState::Live, Some(53.0)),
                ],
            );
            board.pinned = Some(0);
            board.featured = Some(1);
            board.tiles[0].pinned = true;
            assert_eq!(
                AutoLayout::default().tick(&board, &c).style,
                AutoStyle::Grid,
                "a pinned game on {state:?} leaves Auto on the score rule"
            );
        }

        let mut back = snap(
            0,
            &[
                (0, BreakState::Live, Some(51.0)),
                (1, BreakState::Live, Some(50.0)),
                (2, BreakState::Live, Some(52.0)),
                (3, BreakState::Live, Some(53.0)),
            ],
        );
        back.pinned = Some(0);
        back.featured = Some(0);
        back.tiles[0].pinned = true;
        assert_eq!(
            AutoLayout::default().tick(&back, &c).style,
            AutoStyle::MainPlus,
            "the pin holds 1 + n again once the game is live"
        );

        let mut half = snap(
            0,
            &[
                (0, BreakState::Break, Some(51.0)),
                (1, BreakState::Live, Some(50.0)),
                (2, BreakState::Live, Some(52.0)),
                (3, BreakState::Live, Some(53.0)),
            ],
        );
        half.pinned = Some(0);
        half.featured = Some(1);
        half.tiles[0].pinned = true;
        half.tiles[0].breaks_off = true;
        half.tiles[0].brk.halftime = true;
        assert_eq!(
            AutoLayout::default().tick(&half, &c).style,
            AutoStyle::Grid,
            "halftime wins over commercial detection being off"
        );
    }

    /// Focus with short, round numbers: a standout needs a lead over 42 (12 + 30), and stays one
    /// down to 27 (12 + 15).
    fn focus_cfg() -> DirectorConfig {
        let c = cfg(M, 5_000);
        assert_eq!(
            c.auto_layout.focus,
            AutoFocusConfig {
                enabled: true,
                enter_lead: 30.0,
                exit_lead: 15.0,
                min_score: 60.0,
                situation_tier: 4,
                play_tier: 2,
                lead_ms: 30_000,
                hold_ms: 20_000,
                rest_ms: 15_000,
            }
        );
        c
    }

    /// Live games with these scores, the first tile featured.
    fn board(secs: u64, scores: &[f32]) -> UiSnapshot {
        let tiles: Vec<(u8, BreakState, Option<f32>)> = (0u8..)
            .zip(scores)
            .map(|(i, s)| (i, BreakState::Live, Some(*s)))
            .collect();
        let mut s = snap(secs * 1_000, &tiles);
        s.featured = Some(0);
        s
    }

    fn with_state(mut s: UiSnapshot, tile: u8, state: BreakState) -> UiSnapshot {
        for t in s.tiles.iter_mut().filter(|t| t.index == tile) {
            t.brk.state = state;
        }
        for r in s.scores.iter_mut().filter(|r| r.tile == tile) {
            r.break_state = state;
            r.excluded = state != BreakState::Live;
        }
        s
    }

    fn with_moment(mut s: UiSnapshot, tile: u8) -> UiSnapshot {
        for r in s.scores.iter_mut().filter(|r| r.tile == tile) {
            r.moment_next = true;
        }
        s
    }

    /// The first look at a board: the featured game counts as just cut to.
    fn first(s: &UiSnapshot, c: &DirectorConfig) -> AutoStyle {
        AutoLayout::default().tick(s, c).style
    }

    const STANDOUT: &[f32] = &[95.0, 50.0, 40.0];
    const LEADER: &[f32] = &[70.0, 50.0, 40.0];
    const CLOSE: &[f32] = &[55.0, 50.0, 48.0];

    #[test]
    fn focus_asks_for_a_bigger_lead_than_main_plus() {
        let c = focus_cfg();
        assert_eq!(first(&board(0, STANDOUT), &c), AutoStyle::Focus);
        assert_eq!(first(&board(0, LEADER), &c), AutoStyle::MainPlus);
        assert_eq!(first(&board(0, CLOSE), &c), AutoStyle::Grid);
        assert_eq!(
            first(&board(0, &[92.0, 50.0]), &c),
            AutoStyle::MainPlus,
            "a lead of exactly 42 is not over it"
        );
        assert_eq!(first(&board(0, &[92.1, 50.0]), &c), AutoStyle::Focus);
        assert_eq!(
            first(&board(0, &[95.0, 95.0, 20.0]), &c),
            AutoStyle::Grid,
            "two games tied at the top have no standout"
        );
        assert_eq!(
            first(&board(0, &[59.9, 5.0, 4.0]), &c),
            AutoStyle::MainPlus,
            "the best of a quiet slate"
        );
        // The leads sit on top of the switch margin, whatever that is set to.
        let mut wide = focus_cfg();
        wide.hysteresis.margin = 20.0;
        assert_eq!(first(&board(0, STANDOUT), &wide), AutoStyle::MainPlus);
        let mut none = focus_cfg();
        none.hysteresis.margin = 0.0;
        assert_eq!(first(&board(0, &[80.0, 51.0]), &none), AutoStyle::MainPlus);
        assert_eq!(first(&board(0, &[82.0, 51.0]), &none), AutoStyle::Focus);
    }

    #[test]
    fn garbage_time_is_not_a_standout() {
        let mut s = board(0, STANDOUT);
        s.scores[0].garbage = true;
        assert_eq!(first(&s, &focus_cfg()), AutoStyle::MainPlus);
    }

    /// A lead is measured against the leader's own multiplier (ez-085): 1 + n and Focus ask for
    /// the same lead as they would with every game at 1x.
    #[test]
    fn a_multiplier_scales_the_leads_the_layout_asks_for() {
        let at = |scores: &[f32], m: f32| {
            let mut s = board(0, &scores.iter().map(|x| x * m).collect::<Vec<_>>());
            for r in &mut s.scores {
                r.breakdown.user_multiplier = m;
            }
            first(&s, &focus_cfg())
        };
        for m in [0.25, 1.0, 2.0, 3.0] {
            assert_eq!(at(CLOSE, m), AutoStyle::Grid, "{m}x");
            assert_eq!(at(LEADER, m), AutoStyle::MainPlus, "{m}x");
            assert_eq!(at(STANDOUT, m), AutoStyle::Focus, "{m}x");
        }
        // Every game at 0x: nobody leads.
        assert_eq!(at(STANDOUT, 0.0), AutoStyle::Grid);
        // One game at 3x has to lead by three times as much, so a favorite sport does not take
        // the other games off the screen by itself.
        let mut one = board(0, &[150.0, 50.0, 40.0]);
        assert_eq!(first(&one, &focus_cfg()), AutoStyle::Focus);
        one.scores[0].breakdown.user_multiplier = 3.0;
        assert_eq!(first(&one, &focus_cfg()), AutoStyle::MainPlus);
    }

    #[test]
    fn focus_only_ever_shows_the_featured_game() {
        let c = focus_cfg();
        let mut a = AutoLayout::default();
        // Tile 1 is the standout, and the director still has tile 0 on.
        for t in 0..60 {
            let s = board(t, &[50.0, 95.0, 40.0]);
            assert_eq!(a.tick(&s, &c).style, AutoStyle::MainPlus, "{t} s");
        }
        let mut cut = board(60, &[50.0, 95.0, 40.0]);
        cut.featured = Some(1);
        assert_eq!(
            a.tick(&cut, &c).style,
            AutoStyle::Focus,
            "with the cut, on that tick"
        );
        let mut nobody = board(0, STANDOUT);
        nobody.featured = None;
        assert_eq!(first(&nobody, &c), AutoStyle::MainPlus);
    }

    #[test]
    fn a_featured_game_that_pulls_away_waits_out_the_settle() {
        let c = focus_cfg();
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, CLOSE), &c).style, AutoStyle::Grid);
        assert_ne!(a.tick(&board(1, STANDOUT), &c).style, AutoStyle::Focus);
        assert_ne!(a.tick(&board(3, STANDOUT), &c).style, AutoStyle::Focus);
        // A dip starts the wait again.
        assert_ne!(a.tick(&board(4, LEADER), &c).style, AutoStyle::Focus);
        assert_ne!(a.tick(&board(5, STANDOUT), &c).style, AutoStyle::Focus);
        assert_ne!(a.tick(&board(9, STANDOUT), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&board(10, STANDOUT), &c).style, AutoStyle::Focus);
    }

    #[test]
    fn a_standout_stays_until_its_lead_is_well_down() {
        let c = focus_cfg();
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        // Under the 42 it took to get in, and over the 27 it takes to stay.
        for t in 1..=60 {
            let s = board(t, &[77.1, 50.0, 40.0]);
            assert_eq!(a.tick(&s, &c).style, AutoStyle::Focus, "{t} s");
        }
        let under = |t| board(t, &[77.0, 50.0, 40.0]);
        assert_eq!(a.tick(&under(61), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&under(65), &c).style, AutoStyle::Focus);
        // The lead comes back for one tick: the wait starts again.
        assert_eq!(a.tick(&board(66, STANDOUT), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&under(67), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&under(71), &c).style, AutoStyle::Focus);
        assert_eq!(
            a.tick(&under(72), &c).style,
            AutoStyle::MainPlus,
            "the usual rule: a lead of 27 is 1 + n"
        );
    }

    #[test]
    fn focus_lasts_its_hold_and_rests_before_the_next_one() {
        let c = focus_cfg();
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        for t in 1..20 {
            assert_eq!(
                a.tick(&board(t, CLOSE), &c).style,
                AutoStyle::Focus,
                "{t} s: the hold is 20 s"
            );
        }
        assert_eq!(a.tick(&board(20, CLOSE), &c).style, AutoStyle::Grid);
        // A big moment starts Focus on its tick, and even that waits for the rest.
        for t in 21..35 {
            let s = with_moment(board(t, CLOSE), 0);
            assert_eq!(a.tick(&s, &c).style, AutoStyle::Grid, "{t} s");
        }
        let s = with_moment(board(35, CLOSE), 0);
        assert_eq!(a.tick(&s, &c).style, AutoStyle::Focus);
    }

    /// A big moment on `tile`, whose play starts at `play` seconds.
    fn with_play(s: UiSnapshot, tile: u8, play: u64) -> UiSnapshot {
        let mut s = with_moment(s, tile);
        for r in s.scores.iter_mut().filter(|r| r.tile == tile) {
            r.moment_play_at = Some(play * 1_000);
        }
        s
    }

    #[test]
    fn focus_never_starts_in_the_last_ten_seconds_before_the_play() {
        let c = focus_cfg();
        assert_eq!(BigMomentConfig::MIN_LEAD_MS, 10_000);
        for now in 60..120 {
            let style = first(&with_play(board(now, CLOSE), 0, 100), &c);
            let want = if now <= 90 {
                AutoStyle::Focus
            } else {
                AutoStyle::Grid
            };
            assert_eq!(style, want, "{now} s, for a play at 100 s");
        }
        // Not for a standout either: its play is too close for a new layout.
        assert_eq!(
            first(&with_play(board(95, STANDOUT), 0, 100), &c),
            AutoStyle::MainPlus
        );
        // Focus that is on already stays through the play.
        let mut a = AutoLayout::default();
        for now in 90..110 {
            let s = with_play(board(now, CLOSE), 0, 100);
            assert_eq!(a.tick(&s, &c).style, AutoStyle::Focus, "{now} s");
        }
        // And it goes straight over to the other game with no change of layout.
        let mut next = with_play(board(110, CLOSE), 1, 112);
        next.featured = Some(1);
        assert_eq!(a.tick(&next, &c).style, AutoStyle::Focus);
    }

    #[test]
    fn the_rest_after_focus_leaves_ten_seconds_before_the_play() {
        // The worst case: Focus ends on the tick before the next moment comes into view.
        let c = focus_cfg();
        let f = &c.auto_layout.focus;
        let mut a = AutoLayout::default();
        a.tick(&board(0, STANDOUT), &c);
        for t in 1..=20 {
            a.tick(&board(t, CLOSE), &c);
        }
        let play = 21 + f.lead_ms / 1_000;
        let on = (21..play)
            .find(|t| {
                let s = with_play(board(*t, CLOSE), 0, play);
                a.tick(&s, &c).style == AutoStyle::Focus
            })
            .expect("Focus");
        assert_eq!(on, 20 + f.rest_ms / 1_000);
        assert!(play - on >= 10, "{} s before the play", play - on);
    }

    #[test]
    fn focus_gives_way_to_another_games_play_in_time() {
        let c = focus_cfg();
        // Focus has just started, and the other game's play is at 30 s: the 20 s hold and the 5 s
        // settle give way at 15 s, not at 25 s.
        let mut a = AutoLayout::default();
        a.tick(&board(0, STANDOUT), &c);
        for t in 1..15 {
            let s = with_play(board(t, STANDOUT), 1, 30);
            assert_eq!(a.tick(&s, &c).style, AutoStyle::Focus, "{t} s");
        }
        let s = with_play(board(15, STANDOUT), 1, 30);
        assert_eq!(a.tick(&s, &c).style, AutoStyle::MainPlus);
        // Known too late for that: no hurry, or the layout would change right before the play.
        let mut a = AutoLayout::default();
        a.tick(&board(0, STANDOUT), &c);
        for t in 1..20 {
            let s = with_play(board(t, STANDOUT), 1, t + 9);
            assert_eq!(a.tick(&s, &c).style, AutoStyle::Focus, "{t} s");
        }
    }

    #[test]
    fn a_big_moment_needs_no_lead_and_no_wait() {
        let c = focus_cfg();
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, CLOSE), &c).style, AutoStyle::Grid);
        for t in 1..=30 {
            let s = with_moment(board(t, CLOSE), 0);
            assert_eq!(a.tick(&s, &c).style, AutoStyle::Focus, "{t} s");
        }
        // The play is on: the director holds the game for it.
        for t in 31..=45 {
            let mut s = board(t, CLOSE);
            s.scores[0].reason = Reason::BigMoment;
            assert_eq!(a.tick(&s, &c).style, AutoStyle::Focus, "{t} s");
        }
        for t in 46..=50 {
            assert_eq!(
                a.tick(&board(t, CLOSE), &c).style,
                AutoStyle::Focus,
                "{t} s"
            );
        }
        assert_eq!(a.tick(&board(51, CLOSE), &c).style, AutoStyle::Grid);
    }

    /// A play that is already on screen keeps Focus, and does not start it.
    #[test]
    fn a_play_already_showing_does_not_start_focus() {
        let mut s = board(0, CLOSE);
        s.scores[0].reason = Reason::BigMoment;
        assert_eq!(first(&s, &focus_cfg()), AutoStyle::Grid);
    }

    #[test]
    fn a_big_moment_in_another_game_keeps_both_in_view() {
        let c = focus_cfg();
        assert_eq!(
            first(&with_moment(board(0, STANDOUT), 1), &c),
            AutoStyle::MainPlus
        );
        let both = with_moment(with_moment(board(0, CLOSE), 0), 1);
        assert_eq!(first(&both, &c), AutoStyle::Grid);
        // One that starts during Focus ends it, after the hold.
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        let rival = |t| with_moment(board(t, STANDOUT), 1);
        assert_eq!(a.tick(&rival(10), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&rival(19), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&rival(20), &c).style, AutoStyle::MainPlus);
        // In a commercial it has nothing to show.
        let away = with_state(with_moment(board(0, STANDOUT), 1), 1, BreakState::Break);
        assert_eq!(first(&away, &c), AutoStyle::Focus);
    }

    #[test]
    fn a_final_on_the_board_stays_in_view() {
        let c = focus_cfg();
        let done = |t| with_state(board(t, STANDOUT), 2, BreakState::Final);
        assert_eq!(first(&done(0), &c), AutoStyle::MainPlus);
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&done(18), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&done(22), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&done(23), &c).style, AutoStyle::MainPlus);
    }

    #[test]
    fn focus_needs_another_scored_game_in_play() {
        let c = focus_cfg();
        // One game on is the UI's Focus already, by the count (`main_plus`).
        assert_eq!(
            first(&with_moment(board(0, &[95.0]), 0), &c),
            AutoStyle::MainPlus
        );
        let away = |t| {
            with_state(
                with_state(board(t, STANDOUT), 1, BreakState::Break),
                2,
                BreakState::Halftime,
            )
        };
        assert_eq!(first(&away(0), &c), AutoStyle::MainPlus);
        assert_eq!(first(&with_moment(away(0), 0), &c), AutoStyle::MainPlus);
        // The others going to commercial is no reason to leave Focus.
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        for t in 1..=60 {
            assert_eq!(a.tick(&away(t), &c).style, AutoStyle::Focus, "{t} s");
        }
        // A second stream of the same game is not another game.
        let mut twice = board(0, &[95.0, 95.0]);
        twice.scores[1].game_id = "g0".into();
        assert_eq!(first(&twice, &c), AutoStyle::Grid);
        let mut twice = board(0, &[95.0, 95.0, 40.0]);
        twice.scores[1].game_id = "g0".into();
        assert_eq!(first(&twice, &c), AutoStyle::Focus);
    }

    #[test]
    fn a_featured_game_off_the_air_ends_focus_on_that_tick() {
        let c = focus_cfg();
        for state in [
            BreakState::Break,
            BreakState::Halftime,
            BreakState::Intermission,
            BreakState::Delay,
            BreakState::Final,
        ] {
            let mut a = AutoLayout::default();
            assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
            let off = with_moment(with_state(board(1, STANDOUT), 0, state), 0);
            assert_ne!(a.tick(&off, &c).style, AutoStyle::Focus, "{state:?}");
        }
        // A likely break is only a guess: it starts nothing and ends nothing.
        let maybe = |t| with_state(board(t, STANDOUT), 0, BreakState::LikelyBreak);
        assert_eq!(first(&maybe(0), &c), AutoStyle::MainPlus);
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&maybe(1), &c).style, AutoStyle::Focus);
    }

    #[test]
    fn the_feature_moving_takes_focus_with_it_only_for_a_reason() {
        let c = focus_cfg();
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        let mut next = with_moment(board(1, STANDOUT), 1);
        next.featured = Some(1);
        assert_eq!(
            a.tick(&next, &c).style,
            AutoStyle::Focus,
            "straight from one game to the other, with no rest between"
        );
        let mut plain = board(2, CLOSE);
        plain.featured = Some(2);
        assert_eq!(
            a.tick(&plain, &c).style,
            AutoStyle::Grid,
            "no reason of its own: the hold was for the other game"
        );
    }

    #[test]
    fn a_pin_the_director_or_the_setting_rules_focus_out() {
        let c = focus_cfg();
        let mut off = focus_cfg();
        off.auto_layout.focus.enabled = false;
        let strong = |t| with_moment(board(t, STANDOUT), 0);

        // Another game is pinned, live or on a break.
        for state in [BreakState::Live, BreakState::Halftime] {
            let mut a = AutoLayout::default();
            assert_eq!(a.tick(&strong(0), &c).style, AutoStyle::Focus);
            let mut s = with_state(strong(1), 1, state);
            s.pinned = Some(1);
            s.tiles[1].pinned = true;
            assert_eq!(a.tick(&s, &c).style, AutoStyle::MainPlus, "{state:?}");
        }
        // So is the featured game: a pin means 1 + n (ez-050).
        let mut own = strong(0);
        own.pinned = Some(0);
        own.tiles[0].pinned = true;
        assert_eq!(first(&own, &c), AutoStyle::MainPlus);

        // A screen pinned on the phone.
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&strong(0), &c).style, AutoStyle::Focus);
        let phone = |t, pin: u8| {
            let mut s = strong(t);
            s.slots = Some(crate::director::slots::SlotsView {
                capacity: 4,
                margin: M,
                protect_ms: 0,
                break_grace_ms: 0,
                return_grace_ms: 0,
                remove_ms: 0,
                order: vec![0, 1, 2],
                pins: vec![pin],
                last: None,
                candidates: vec![],
                cut_line: None,
                next: None,
                guards: Default::default(),
            });
            s
        };
        assert_eq!(a.tick(&phone(1, 0), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&phone(2, 2), &c).style, AutoStyle::MainPlus);

        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&strong(0), &c).style, AutoStyle::Focus);
        let mut manual = strong(1);
        manual.director_on = false;
        assert_eq!(a.tick(&manual, &c).style, AutoStyle::MainPlus);

        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&strong(0), &c).style, AutoStyle::Focus);
        assert_eq!(a.tick(&strong(1), &off).style, AutoStyle::MainPlus);
    }

    #[test]
    fn a_stream_added_during_focus_is_shown() {
        let c = focus_cfg();
        let mut a = AutoLayout::default();
        assert_eq!(a.tick(&board(0, STANDOUT), &c).style, AutoStyle::Focus);
        let four = |t| board(t, &[95.0, 50.0, 40.0, 30.0]);
        for t in 1..16 {
            assert_eq!(a.tick(&four(t), &c).style, AutoStyle::MainPlus, "{t} s");
        }
        assert_eq!(a.tick(&four(16), &c).style, AutoStyle::Focus);
        // One taken off the board changes nothing for the game on screen.
        assert_eq!(a.tick(&board(17, STANDOUT), &c).style, AutoStyle::Focus);
    }

    #[test]
    fn a_picture_nobody_decodes_does_not_make_a_standout() {
        let c = focus_cfg();
        let mut s = board(0, &[100.0, 50.0]);
        s.scores[1].content = ContentType::Unknown;
        s.scores[1].breakdown = crate::director::FeatureBreakdown {
            situation: 80.0,
            sport_weight: 1.0,
            playoff: 1.0,
            content: 0.5,
            liveness: 1.0,
            total: 50.0,
            ..Default::default()
        };
        assert_eq!(
            first(&s, &c),
            AutoStyle::MainPlus,
            "50 is 90 on a live picture"
        );
        s.scores[1].breakdown.situation = 10.0;
        assert_eq!(first(&s, &c), AutoStyle::Focus, "55 on a live picture");
    }

    /// Scores, breaks, cuts and big moments at random, a second at a time. Off is the old Auto.
    /// On, Focus leaves only for the reasons it may, rests as long as it says, and what is under it
    /// is the old Auto still.
    #[test]
    fn focus_never_flaps_and_leaves_the_rest_of_auto_alone() {
        let on = focus_cfg();
        let mut off = focus_cfg();
        off.auto_layout.focus.enabled = false;
        let (mut spans, mut soft_exits) = (0, 0);
        for seed in 1..=20u64 {
            let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
            let mut roll = |n: u64| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                x % n
            };
            let (mut a, mut b, mut plain) = (
                AutoLayout::default(),
                AutoLayout::default(),
                AutoLayout::default(),
            );
            let mut scores = [70.0f32, 50.0, 45.0, 40.0];
            let mut state = [BreakState::Live; 4];
            let (mut featured, mut moment) = (0u8, None);
            let (mut since, mut ended): (Option<(u64, u8)>, Option<u64>) = (None, None);
            for t in 0..1_200u64 {
                for s in &mut scores {
                    *s = (*s + roll(17) as f32 - 8.0).clamp(5.0, 120.0);
                }
                if roll(20) == 0 {
                    let i = roll(4) as usize;
                    state[i] = if state[i] == BreakState::Live {
                        BreakState::Break
                    } else {
                        BreakState::Live
                    };
                }
                if roll(25) == 0 {
                    featured = roll(4) as u8;
                }
                if roll(15) == 0 {
                    moment = (roll(2) == 0).then(|| roll(4) as u8);
                }
                let mut s = board(t, &scores);
                for (i, st) in (0u8..).zip(state) {
                    s = with_state(s, i, st);
                }
                if let Some(m) = moment {
                    s = with_moment(s, m);
                }
                s.featured = Some(featured);
                let (with, without) = (a.tick(&s, &on), b.tick(&s, &off));
                assert_eq!(without, plain.usual(&s, &off), "seed {seed}, {t} s");
                assert_eq!(with.on, without.on);
                if with.style == AutoStyle::Focus {
                    assert_eq!(state[usize::from(featured)], BreakState::Live);
                    if since.is_none() {
                        spans += 1;
                        assert!(
                            ended.is_none_or(|e| t - e >= 15),
                            "seed {seed}, {t} s: back too soon"
                        );
                    }
                    if since.is_none_or(|(_, tile)| tile != featured) {
                        since = Some((t, featured));
                    }
                } else {
                    assert_eq!(with.style, without.style);
                    if let Some((start, tile)) = since.take() {
                        let forced =
                            tile != featured || state[usize::from(tile)] != BreakState::Live;
                        soft_exits += u32::from(!forced);
                        assert!(
                            forced || t - start >= 20,
                            "seed {seed}, {t} s: gone after {} s",
                            t - start
                        );
                        ended = Some(t);
                    }
                }
            }
        }
        assert!(spans > 100 && soft_exits > 20, "{spans} {soft_exits}");
    }
}
