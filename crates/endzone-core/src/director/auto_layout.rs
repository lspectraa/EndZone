//! The desktop's Auto layout style: an equal grid, or a main tile plus the rest (1 + n).
//!
//! The desktop UI sizes Auto by how many games are on (`src/lib/slots.ts` `autoBoard`: live,
//! likely break and final tiles count; commercials only fill spare slots; halftime,
//! intermission and delay stay off). This module decides the *shape* from the director's scores,
//! and the UI picks the layout of that shape for the count:
//!
//! | games on | [`AutoStyle::MainPlus`] | [`AutoStyle::Grid`] |
//! |----------|-------------------------|---------------------|
//! | 1        | Focus                   | Focus               |
//! | 2 – 4    | 1 + 3                   | Quad                |
//! | 5 – 6    | 1 + 5                   | Six                 |
//! | 7 – 8    | 1 + 7                   | Eight               |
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
//! **Settle.** A new style, and a game leaving the grid (a commercial, while the featured game
//! stays the same), shows only after it has been wanted for [`AutoLayoutConfig::settle_ms`].
//! A game that comes back, including a manual "It's back", joins the grid on that tick so it
//! does not drop out of the layout or leave a headline filler in its place. A change of the
//! featured game applies the layout on the same tick, so the picture and the audio move
//! together. Adding or removing a stream applies at once (the board itself changed). Pure and
//! deterministic, on the engine clock.

use super::config::{AutoLayoutConfig, DirectorConfig};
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
}

/// Per-engine state for the settle time.
#[derive(Debug, Clone, Default)]
pub struct AutoLayout {
    shown: Option<Shown>,
    /// A different style or sizing set, wanted since this time, for the same streams.
    pending: Option<(AutoStyle, Vec<u8>, Millis)>,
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
    ) -> AutoLayoutPick {
        self.shown = Some(Shown {
            style,
            on: on.clone(),
            board,
            featured,
        });
        self.pending = None;
        AutoLayoutPick { style, on }
    }

    /// The style and the tiles that size the grid for this snapshot.
    pub fn tick(&mut self, snap: &UiSnapshot, cfg: &DirectorConfig) -> AutoLayoutPick {
        let board = board_of(snap);
        let want_on = sizing_on(snap);
        let scores: Vec<f32> = in_play(snap).iter().filter_map(|(_, s)| *s).collect();
        let want_style = style_for(&scores, cfg.hysteresis.margin);
        let settle = AutoLayoutConfig::SETTLE.clamp(cfg.auto_layout.settle_ms);
        let now = snap.now;
        let featured = snap.featured;
        let same_board = self.shown.as_ref().is_some_and(|s| s.board == board);
        let featured_moved = self.shown.as_ref().is_some_and(|s| s.featured != featured);
        // A stream was added or removed, or the director switched games: the layout applies
        // on this tick so the picture changes with the audio.
        if !same_board || featured_moved {
            return self.show(want_style, want_on, board, featured);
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
            return self.show(want_style, want_on, board, featured);
        }
        self.pending = Some((want_style, want_on, since));
        let shown = self.shown.as_mut().expect("shown");
        shown.on = showing.clone();
        shown.featured = featured;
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
            auto_layout: AutoLayoutConfig { settle_ms },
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
}
