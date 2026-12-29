//! Watermark reader tests: synthetic frames drawn in-test (the picture watch's `synth` frames
//! plus painted tag words) and synthetic reads for the tracker.

use super::scenes::{Broadcast, Bug, Show};
use super::*;
use crate::breaks::picture::{synth, PictureWatch};
use crate::breaks::text::{paint_face, Face};

fn cfg() -> WatermarkConfig {
    WatermarkConfig::default()
}

fn look(bug: bool, logo: bool) -> synth::Look {
    synth::Look {
        logo,
        bug,
        bar: false,
        bar_phase: 0,
        commercial: false,
    }
}

/// A game frame at `clock` (the scorebug's clock ticks every frame), optionally with a tag word
/// painted in the top band, clear of the scorebug (top left) and the network mark (top right).
fn frame(clock: u32, bug: bool, logo: bool, tag: Option<&str>) -> GrayFrame {
    let mut f = synth::frame(clock, &look(bug, logo));
    if let Some(word) = tag {
        paint_face(&mut f, 80, 10, word, Face::Broadcast);
    }
    f
}

fn commercial(clock: u32) -> GrayFrame {
    synth::frame(
        clock,
        &synth::Look {
            logo: false,
            bug: false,
            bar: false,
            bar_phase: 0,
            commercial: true,
        },
    )
}

// ---------- tag words ----------

#[test]
fn tag_words_match_exactly_or_with_a_small_misread() {
    assert_eq!(match_tag("REPLAY"), Some((Tag::Replay, 1.0)));
    assert_eq!(match_tag("Replay"), Some((Tag::Replay, 1.0)));
    assert_eq!(match_tag("INSTANT"), None);
    assert_eq!(match_tag("HIGHLIGHTS"), Some((Tag::Highlight, 1.0)));
    assert_eq!(match_tag("LIVE"), Some((Tag::Live, 1.0)));
    // One wrong letter in a six-letter word (the bitmap reader confuses P and R).
    let (t, s) = match_tag("REPIAY").unwrap();
    assert_eq!(t, Tag::Replay);
    assert!((s - 5.0 / 6.0).abs() < 1e-6);
    // Two in a long word.
    assert_eq!(
        match_tag("HIGHL1GHT5").map(|(t, _)| t),
        Some(Tag::Highlight)
    );
    // LIVE must be exact; other words are not tags.
    assert_eq!(match_tag("LIVF"), None);
    assert_eq!(match_tag("OLIVE"), None);
    assert_eq!(match_tag("CWT"), None);
    assert_eq!(match_tag("4TH"), None);
    assert_eq!(match_tag(""), None);
}

// ---------- the picture watch's per-frame read ----------

#[test]
fn a_replay_tag_in_the_top_band_is_read_by_the_built_in_reader() {
    let mut w = PictureWatch::default();
    let first = w.push(&frame(600, false, true, Some("REPLAY")));
    assert_eq!(
        first.mark.tag, None,
        "the first frame has no previous one to hold still against"
    );
    let next = w.push(&frame(600, false, true, Some("REPLAY")));
    assert_eq!(next.mark.tag, Some((Tag::Replay, 1.0)));
}

#[test]
fn highlight_and_live_tags_are_read_too() {
    let mut w = PictureWatch::default();
    w.push(&frame(600, false, true, Some("HIGHLIGHTS")));
    assert_eq!(
        w.push(&frame(600, false, true, Some("HIGHLIGHTS")))
            .mark
            .tag,
        Some((Tag::Highlight, 1.0))
    );
    let mut w = PictureWatch::default();
    w.push(&frame(600, true, true, Some("LIVE")));
    assert_eq!(
        w.push(&frame(599, true, true, Some("LIVE"))).mark.tag,
        Some((Tag::Live, 1.0))
    );
}

#[test]
fn no_watermark_reads_nothing() {
    let mut w = PictureWatch::default();
    for clock in (590..600).rev() {
        let m = w.push(&frame(clock, true, false, None)).mark;
        assert_eq!(m.tag, None);
        assert_eq!(m.network, None, "no corner mark to learn");
    }
}

#[test]
fn a_tag_on_a_moving_picture_is_not_an_overlay() {
    let mut w = PictureWatch::default();
    let mut a = frame(600, false, true, Some("REPLAY"));
    w.push(&a);
    // The word stays, everything around it moves: a sign in the crowd, not a tag.
    for y in 0..30 {
        for x in 64..130 {
            let i = y * a.width + x;
            if a.pixels[i] != 240 {
                a.pixels[i] = ((x * 7 + y * 13) % 120) as u8;
            }
        }
    }
    assert_eq!(w.push(&a).mark.tag, None);
}

#[test]
fn the_system_read_supplies_the_tag_when_the_shell_has_one() {
    let mut w = PictureWatch::default();
    let f = frame(600, false, true, None);
    let words = [ScreenWord {
        text: "Replay".into(),
        x: 0.42,
        y: 0.09,
        w: 0.19,
        h: 0.08,
    }];
    w.push_read(&f, Some(&words), None);
    assert_eq!(
        w.push_read(&f, Some(&words), None).mark.tag,
        Some((Tag::Replay, 1.0))
    );
    // A word in the middle of the picture is not a tag (the bands are where overlays sit).
    let mid = [ScreenWord {
        text: "REPLAY".into(),
        x: 0.4,
        y: 0.48,
        w: 0.2,
        h: 0.06,
    }];
    assert_eq!(w.push_read(&f, Some(&mid), None).mark.tag, None);
}

#[test]
fn the_network_mark_is_learned_with_the_scorebug_up_and_read_without_it() {
    let mut w = PictureWatch::default();
    let mut clock = 700;
    let mut learned_after = None;
    for n in 0..12 {
        let up = w.push(&frame(clock, true, true, None));
        clock -= 1;
        if up.mark.network.is_some() && learned_after.is_none() {
            learned_after = Some(n);
        }
    }
    let n = learned_after.expect("the corner mark is learned while the game is on");
    assert!(
        n >= 5,
        "it must hold still for a few frames first (learned on frame {n})"
    );
    // A replay: the scorebug goes, the network mark stays.
    let replay = w.push(&frame(clock, false, true, None)).mark;
    assert!(replay.network.unwrap() > 0.9, "{replay:?}");
    // A commercial: both go.
    let ad = w.push(&commercial(clock)).mark;
    assert!(ad.network.unwrap() < 0.1, "{ad:?}");
}

#[test]
fn a_commercial_never_teaches_the_mark() {
    let mut w = PictureWatch::default();
    // A still card with a corner graphic and no scorebug, for a long time.
    for _ in 0..12 {
        assert_eq!(w.push(&frame(600, false, true, None)).mark.network, None);
    }
}

// ---------- the tracker: confidence and hysteresis ----------

fn tag(t: Tag) -> MarkRead {
    MarkRead {
        tag: Some((t, 1.0)),
        network: None,
    }
}

fn net(p: f32) -> MarkRead {
    MarkRead {
        tag: None,
        network: Some(p),
    }
}

#[test]
fn a_replay_tag_is_reported_once_it_has_held_and_confidence_climbs() {
    let mut t = WatermarkTracker::default();
    let c = cfg();
    let s0 = t.update(&tag(Tag::Replay), 0, &c);
    assert_eq!(s0.state, Watermark::Unknown, "one frame is not enough");
    let s1 = t.update(&tag(Tag::Replay), 1_000, &c);
    assert_eq!(
        s1.state,
        Watermark::Unknown,
        "above the bar, waiting out the hold"
    );
    let s2 = t.update(&tag(Tag::Replay), 2_000, &c);
    assert_eq!(s2.state, Watermark::Replay);
    assert!((s2.confidence - 0.875).abs() < 1e-6, "{}", s2.confidence);
    let s3 = t.update(&tag(Tag::Replay), 3_000, &c);
    assert!(s3.confidence > s2.confidence);
}

#[test]
fn a_one_frame_flicker_never_flips_the_state() {
    let mut t = WatermarkTracker::default();
    let c = cfg();
    for i in 0..5 {
        t.update(&net(1.0), i * 1_000, &c);
    }
    assert_eq!(t.signal(4_000, 5_000).state, Watermark::Network);
    // One frame with a REPLAY read, one frame with the mark missing: nothing changes.
    assert_eq!(
        t.update(&tag(Tag::Replay), 5_000, &c).state,
        Watermark::Network
    );
    assert_eq!(t.update(&net(0.0), 6_000, &c).state, Watermark::Network);
    assert_eq!(t.update(&net(1.0), 7_000, &c).state, Watermark::Network);
    // Alternating reads never build enough confidence to switch.
    let mut t = WatermarkTracker::default();
    for i in 0..20 {
        let r = if i % 2 == 0 {
            tag(Tag::Replay)
        } else {
            MarkRead::default()
        };
        assert_eq!(
            t.update(&r, i * 1_000, &c).state,
            Watermark::Unknown,
            "frame {i}"
        );
    }
}

#[test]
fn exit_needs_the_confidence_to_fall_below_the_lower_threshold() {
    let mut t = WatermarkTracker::default();
    let c = cfg();
    for i in 0..4 {
        t.update(&tag(Tag::Highlight), i * 1_000, &c);
    }
    assert_eq!(t.signal(3_000, 5_000).state, Watermark::Highlight);
    // First frame without the tag: 0.47 is under the enter bar (0.7) but over exit (0.4).
    let s = t.update(&MarkRead::default(), 4_000, &c);
    assert_eq!(s.state, Watermark::Highlight);
    assert!(
        s.confidence < c.enter && s.confidence > c.exit,
        "{}",
        s.confidence
    );
    // Second: under exit, then held for a second before it is reported.
    assert_eq!(
        t.update(&MarkRead::default(), 5_000, &c).state,
        Watermark::Highlight
    );
    assert_eq!(
        t.update(&MarkRead::default(), 6_000, &c).state,
        Watermark::Unknown
    );
}

#[test]
fn network_mark_present_and_gone_and_a_tag_wins() {
    let mut t = WatermarkTracker::default();
    let c = cfg();
    for i in 0..4 {
        t.update(&net(1.0), i * 1_000, &c);
    }
    let s = t.signal(3_000, 5_000);
    assert_eq!(s.state, Watermark::Network);
    assert!(s.confidence >= c.enter);
    for i in 4..9 {
        t.update(&net(0.0), i * 1_000, &c);
    }
    let s = t.signal(8_000, 5_000);
    assert_eq!(s.state, Watermark::Clear);
    assert!(
        s.confidence >= c.enter,
        "confidence that the mark is gone: {}",
        s.confidence
    );
    // A REPLAY tag over the mark: the tag is the state.
    for i in 9..13 {
        t.update(
            &MarkRead {
                tag: Some((Tag::Replay, 0.83)),
                network: Some(1.0),
            },
            i * 1_000,
            &c,
        );
    }
    assert_eq!(t.signal(12_000, 5_000).state, Watermark::Replay);
}

#[test]
fn an_uncertain_mark_is_unknown_and_a_quiet_tile_goes_stale() {
    let mut t = WatermarkTracker::default();
    let c = cfg();
    for i in 0..6 {
        // Half a match, frame after frame: neither there nor gone.
        assert_eq!(t.update(&net(0.5), i * 1_000, &c).state, Watermark::Unknown);
    }
    for i in 6..10 {
        t.update(&net(1.0), i * 1_000, &c);
    }
    assert_eq!(t.signal(9_000, 5_000).state, Watermark::Network);
    // No frame for longer than the stale time: Unknown, confidence 0.
    assert_eq!(t.signal(14_001, 5_000), WatermarkSignal::default());
}

#[test]
fn a_higher_confidence_bar_takes_longer_and_the_gap_is_kept() {
    let strict = WatermarkConfig {
        enter: 0.95,
        ..cfg()
    };
    let (enter, exit) = strict.thresholds();
    assert_eq!(enter, 0.95);
    assert!(exit <= enter - 0.1 + 1e-6);
    let mut t = WatermarkTracker::default();
    let mut reported = None;
    for i in 0..10 {
        if t.update(&tag(Tag::Replay), i * 1_000, &strict).state == Watermark::Replay {
            reported = Some(i);
            break;
        }
    }
    // 0.5, 0.75, 0.875, 0.9375, 0.969 (over 0.95 on frame 4), held a second: frame 5.
    assert_eq!(reported, Some(5));
    // A bar set under the exit threshold still leaves a gap.
    let loose = WatermarkConfig {
        enter: 0.3,
        exit: 0.4,
        ..cfg()
    };
    let (enter, exit) = loose.thresholds();
    assert!(exit < enter);
}

#[test]
fn the_tracker_follows_real_frames_from_replay_to_live() {
    // Frames → picture watch → tracker, as the engine runs them.
    let mut w = PictureWatch::default();
    let mut t = WatermarkTracker::default();
    let c = cfg();
    let mut now = 0;
    let mut clock = 900;
    let step = |w: &mut PictureWatch, t: &mut WatermarkTracker, now: &mut Millis, f: GrayFrame| {
        let up = w.push(&f);
        *now += 1_000;
        t.update(&up.mark, *now, &c)
    };
    for _ in 0..10 {
        step(&mut w, &mut t, &mut now, frame(clock, true, true, None));
        clock -= 1;
    }
    // The game with its scorebug: the mark is up (Network); the classifier calls it live
    // because the scorebug is there.
    assert_eq!(t.signal(now, 5_000).state, Watermark::Network);
    let mut seen = Vec::new();
    for _ in 0..6 {
        seen.push(
            step(
                &mut w,
                &mut t,
                &mut now,
                frame(clock, false, true, Some("REPLAY")),
            )
            .state,
        );
    }
    assert_eq!(seen.last(), Some(&Watermark::Replay), "{seen:?}");
    for _ in 0..6 {
        step(&mut w, &mut t, &mut now, frame(clock, true, true, None));
        clock -= 1;
    }
    assert_eq!(t.signal(now, 5_000).state, Watermark::Network);
}

#[test]
fn a_mark_is_trusted_only_once_it_left_for_a_commercial() {
    let mut t = WatermarkTracker::default();
    assert!(!t.mark_leaves_for_breaks(), "nothing known yet");
    t.note_break_sample(Some(false));
    t.note_break_sample(Some(false));
    t.note_break_sample(None);
    assert!(!t.mark_leaves_for_breaks(), "two samples are not enough");
    t.note_break_sample(Some(false));
    assert!(t.mark_leaves_for_breaks());
    // Up as often as gone still counts (a network promo or two in the pod).
    for _ in 0..3 {
        t.note_break_sample(Some(true));
    }
    assert!(t.mark_leaves_for_breaks());
    t.note_break_sample(Some(true));
    assert!(
        !t.mark_leaves_for_breaks(),
        "a mark that stays up through commercials is not a highlight cue"
    );
}

// ---------- the network mark over a moving picture: visible, see-through, absent (ez-047) ----------

/// The network mark's reading on each of `n` samples of `show`.
fn readings(w: &mut PictureWatch, b: &mut Broadcast, show: Show, n: usize) -> Vec<Option<f32>> {
    (0..n).map(|_| w.push(&b.next(show)).mark.network).collect()
}

fn there(r: &Option<f32>) -> bool {
    r.is_some_and(|p| p >= cfg().enter)
}

fn gone(r: &Option<f32>) -> bool {
    r.is_some_and(|p| p <= 1.0 - cfg().enter)
}

/// Learned within 30 samples of play, there through play and a highlight, gone in a commercial. Many
/// more streams are in `engine::tests::see_through_sweep`.
fn follows_the_mark(opacity: f32, seed: u32) {
    let mut b = Broadcast::new(seed, Some(opacity));
    let mut w = PictureWatch::default();
    // One sample over a white patch may miss it, never two in a row.
    let steady = |r: &[Option<f32>]| r.windows(2).all(|r| r.iter().any(there));
    let live = readings(&mut w, &mut b, Show::Live, 40);
    assert!(steady(&live[30..]), "play: {live:?}");
    let highlight = readings(&mut w, &mut b, Show::Highlight, 20);
    assert!(steady(&highlight), "highlight: {highlight:?}");
    let ad = readings(&mut w, &mut b, Show::Commercial, 20);
    assert!(!ad.iter().any(there), "commercial: {ad:?}");
    assert!(
        ad.iter().filter(|r| gone(r)).count() >= 18,
        "commercial: {ad:?}"
    );
    let back = readings(&mut w, &mut b, Show::Live, 5);
    assert!(steady(&back), "play again: {back:?}");
}

#[test]
fn a_fully_visible_mark_is_there_in_play_and_highlights_and_gone_in_commercials() {
    follows_the_mark(1.0, 1);
}

#[test]
fn a_half_transparent_mark_is_there_in_play_and_highlights_and_gone_in_commercials() {
    follows_the_mark(0.45, 2);
}

#[test]
fn a_mark_at_thirty_percent_is_there_in_play_and_highlights_and_gone_in_commercials() {
    follows_the_mark(0.3, 3);
}

#[test]
fn a_mark_at_fifteen_percent_is_there_in_play_and_highlights_and_gone_in_commercials() {
    follows_the_mark(0.15, 2);
}

#[test]
fn a_channel_with_no_mark_teaches_none() {
    for bug in [Bug::Solid, Bug::Glass] {
        let mut b = Broadcast::new(1, None);
        b.bug = bug;
        let mut w = PictureWatch::default();
        for (show, n) in [
            (Show::Live, 50),
            (Show::Highlight, 5),
            (Show::Commercial, 5),
        ] {
            let r = readings(&mut w, &mut b, show, n);
            assert!(r.iter().all(Option::is_none), "{bug:?} {show:?}: {r:?}");
        }
    }
}

/// Four samples a second (the fastest commercial check): the camera moves little between them.
#[test]
fn a_see_through_mark_is_learned_at_the_fastest_check() {
    for (opacity, want) in [(Some(0.3), true), (None, false)] {
        let mut b = Broadcast::new(4, opacity);
        b.rate = 4;
        let mut w = PictureWatch::default();
        let live = readings(&mut w, &mut b, Show::Live, 60);
        assert_eq!(there(&live[59]), want, "{live:?}");
        let highlight = readings(&mut w, &mut b, Show::Highlight, 12);
        assert_eq!(highlight.iter().all(there), want, "{highlight:?}");
    }
}

#[test]
fn a_see_through_mark_is_learned_only_while_the_scorebug_is_up() {
    let mut b = Broadcast::new(1, Some(0.3));
    let mut w = PictureWatch::default();
    let r = readings(&mut w, &mut b, Show::Highlight, 30);
    assert!(r.iter().all(Option::is_none), "{r:?}");
    // A commercial with a mark on it teaches nothing either.
    b.stays = true;
    let r = readings(&mut w, &mut b, Show::Commercial, 30);
    assert!(r.iter().all(Option::is_none), "{r:?}");
}

/// A sponsor's patch that comes and goes with the scorebug holds still, so it is learned first. It
/// does not keep the see-through mark from being learned.
#[test]
fn a_patch_beside_the_scorebug_does_not_hide_a_see_through_mark() {
    let mut b = Broadcast::new(2, Some(0.3));
    b.bug = Bug::Patch;
    let mut w = PictureWatch::default();
    readings(&mut w, &mut b, Show::Live, 40);
    let highlight = readings(&mut w, &mut b, Show::Highlight, 10);
    assert!(
        highlight.iter().filter(|r| there(r)).count() >= 9,
        "{highlight:?}"
    );
}

/// The channel takes its mark away while the game goes on: it is dropped, not read as gone for the
/// rest of the game, and the next one is learned.
#[test]
fn a_see_through_mark_that_leaves_during_play_is_dropped_and_learned_again() {
    let mut b = Broadcast::new(3, Some(0.3));
    let mut w = PictureWatch::default();
    assert!(there(&readings(&mut w, &mut b, Show::Live, 40)[39]));
    b.opacity = None;
    let r = readings(&mut w, &mut b, Show::Live, 12);
    assert_eq!(r[11], None, "{r:?}");
    b.opacity = Some(0.3);
    let r = readings(&mut w, &mut b, Show::Live, 60);
    assert!(there(&r[59]), "{r:?}");
}

/// A picture that is light where the mark is dark correlates below zero. That is a frame without
/// the mark. It used to read as "can't tell", which kept the last state: the mark still up.
#[test]
fn the_opposite_of_a_solid_mark_reads_as_gone() {
    let mut w = PictureWatch::default();
    let mut clock = 700;
    for _ in 0..12 {
        w.push(&frame(clock, true, true, None));
        clock -= 1;
    }
    let mut ad = frame(clock, false, true, None);
    for p in &mut ad.pixels {
        // Not the exact negative: that one can't be told from a frame that was not scored.
        *p = 250 - *p / 2 - (*p % 7);
    }
    assert_eq!(w.push(&ad).mark.network, Some(0.0));
}
