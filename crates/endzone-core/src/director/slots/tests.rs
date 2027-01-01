//! The phone's screen layer. The first part ports the 38 vitest cases the layer had in
//! `src/mobile/lib/tileSlots.test.ts` (same numbers, margin 8 as before); the rest covers the
//! 2026-12-04 audit (E1 break semantics, E3 the cut on screen, E4 suppressions and restarts, E5
//! the cut's toast) and runs the real engine (director + break detector) for E1.

use super::*;
use crate::director::{FeatureBreakdown, Reason};

const T0: Millis = 100_000;

fn rules() -> SlotRules {
    SlotRules {
        capacity: 4,
        margin: 8.0,
        protect_ms: 20_000,
        break_grace_ms: 180_000,
        return_grace_ms: 30_000,
        remove_ms: 300_000,
    }
}

fn cap(n: u8) -> SlotRules {
    SlotRules {
        capacity: n,
        ..rules()
    }
}

#[derive(Default, Clone)]
struct Opts {
    listening: Option<u8>,
    program: Option<u8>,
    /// tile → engine time its break began
    breaks: Vec<(u8, Millis)>,
    /// tile → engine time it came back from a commercial (not confirmed yet)
    returning: Vec<(u8, Millis)>,
    kept: Vec<u8>,
}

fn lp(listening: u8, program: u8) -> Opts {
    Opts {
        listening: Some(listening),
        program: Some(program),
        ..Opts::default()
    }
}

/// Candidates from (tile, score) pairs.
fn inp(now: Millis, scores: &[(u8, f32)], o: &Opts) -> SlotInput {
    SlotInput {
        now,
        candidates: scores
            .iter()
            .map(|(t, score)| {
                let brk = o.breaks.iter().find(|(x, _)| x == t).map(|(_, at)| *at);
                let ret = o.returning.iter().find(|(x, _)| x == t).map(|(_, at)| *at);
                let (phase, since) = match (brk, ret) {
                    (Some(at), _) => (SlotPhase::Break, at),
                    (None, Some(at)) => (SlotPhase::Returning, at),
                    _ => (SlotPhase::Live, 0),
                };
                SlotCandidate {
                    tile: *t,
                    score: *score,
                    phase,
                    since,
                    kept_final: o.kept.contains(t),
                }
            })
            .collect(),
        listening: o.listening,
        program: o.program,
    }
}

fn run(s: &SlotState, i: &SlotInput) -> SlotState {
    step(s, i, &rules())
}

fn run_with(s: &SlotState, i: &SlotInput, r: &SlotRules) -> SlotState {
    step(s, i, r)
}

/// Steady state with these scores, protection over (t = 100 s).
fn settled(scores: &[(u8, f32)], o: &Opts) -> (SlotState, Millis) {
    let s = run(&SlotState::default(), &inp(0, scores, o));
    (run(&s, &inp(T0, scores, o)), T0)
}

fn sorted(mut v: Vec<u8>) -> Vec<u8> {
    v.sort_unstable();
    v
}

/// Same screens and bookkeeping (the step clock aside).
fn same(a: &SlotState, b: &SlotState) -> bool {
    SlotState {
        last_now: None,
        ..a.clone()
    } == SlotState {
        last_now: None,
        ..b.clone()
    }
}

fn last(s: &SlotState) -> &Promotion {
    s.last.as_ref().expect("a promotion")
}

const BASE4: [(u8, f32); 4] = [(0, 60.0), (1, 50.0), (2, 40.0), (3, 30.0)];

fn with(base: &[(u8, f32)], extra: &[(u8, f32)]) -> Vec<(u8, f32)> {
    let mut v: Vec<(u8, f32)> = base
        .iter()
        .filter(|(t, _)| !extra.iter().any(|(x, _)| x == t))
        .copied()
        .collect();
    v.extend_from_slice(extra);
    v
}

// ---- selection and fill ----

#[test]
fn shows_the_best_four_ties_to_the_lower_tile() {
    let scores = [
        (0, 10.0),
        (1, 50.0),
        (2, 40.0),
        (3, 40.0),
        (4, 40.0),
        (5, 5.0),
        (6, 70.0),
        (7, 20.0),
    ];
    let s = run(&SlotState::default(), &inp(0, &scores, &Opts::default()));
    assert_eq!(s.order, [6, 1, 2, 3]);
    assert!(s.last.is_none());
}

#[test]
fn always_includes_the_listening_and_program_tiles_even_when_weak() {
    let scores = [
        (0, 90.0),
        (1, 80.0),
        (2, 70.0),
        (3, 60.0),
        (4, 50.0),
        (5, 1.0),
        (6, 2.0),
    ];
    let s = run(&SlotState::default(), &inp(0, &scores, &lp(5, 6)));
    assert_eq!(s.order[..2], [5, 6]);
    assert_eq!(sorted(s.order.clone()), [0, 1, 5, 6]);
}

#[test]
fn never_shows_more_than_four_even_with_a_higher_capacity() {
    let scores = [(0, 1.0), (1, 2.0), (2, 3.0), (3, 4.0), (4, 5.0), (5, 6.0)];
    let s = run_with(
        &SlotState::default(),
        &inp(0, &scores, &Opts::default()),
        &cap(8),
    );
    assert_eq!(s.order.len(), 4);
    assert_eq!(SlotRules::new(&DirectorConfig::default(), 8).capacity, 4);
}

#[test]
fn fills_a_free_screen_when_a_shown_tile_loses_its_stream() {
    let o = Opts::default();
    let (s, t) = settled(&[(0, 50.0), (1, 40.0), (2, 30.0), (3, 20.0), (4, 10.0)], &o);
    assert_eq!(s.order, [0, 1, 2, 3]);
    let next = run(
        &s,
        &inp(t + 1000, &[(0, 50.0), (2, 30.0), (3, 20.0), (4, 10.0)], &o),
    );
    assert_eq!(next.order, [0, 2, 3, 4]);
    assert!(next.last.is_none(), "a fill is silent");
}

#[test]
fn is_deterministic_and_changes_nothing_when_nothing_changes() {
    let scores = [(0, 50.0), (1, 40.0), (2, 30.0), (3, 20.0), (4, 15.0)];
    let o = Opts::default();
    let a = run(&SlotState::default(), &inp(0, &scores, &o));
    let b = run(&SlotState::default(), &inp(0, &scores, &o));
    assert_eq!(a, b);
    assert!(same(&run(&a, &inp(5_000, &scores, &o)), &a));
}

// ---- margin promotion ----

#[test]
fn does_not_promote_below_the_margin() {
    let o = Opts::default();
    let (s, t) = settled(&with(&BASE4, &[(4, 20.0)]), &o);
    let next = run(&s, &inp(t + 1000, &with(&BASE4, &[(4, 37.9)]), &o));
    assert_eq!(next.order, [0, 1, 2, 3]);
}

#[test]
fn promotes_at_exactly_the_margin_into_the_weakest_tiles_screen() {
    let o = Opts::default();
    let (s, t) = settled(&with(&BASE4, &[(4, 20.0)]), &o);
    let next = run(&s, &inp(t + 1000, &with(&BASE4, &[(4, 38.0)]), &o));
    assert_eq!(next.order, [0, 1, 2, 4]);
    let p = last(&next);
    assert_eq!(
        (p.kind, p.incoming, p.outgoing, p.at),
        (PromotionKind::Margin, 4, 3, t + 1000)
    );
}

#[test]
fn makes_at_most_one_promotion_per_step() {
    let o = Opts::default();
    let (s, t) = settled(&with(&BASE4, &[(4, 1.0), (5, 1.0)]), &o);
    let hot = with(&BASE4, &[(4, 95.0), (5, 90.0)]);
    let one = run(&s, &inp(t + 1000, &hot, &o));
    assert_eq!(one.order, [0, 1, 2, 4]);
    let two = run(&one, &inp(t + 2000, &hot, &o));
    assert_eq!(two.order, [0, 1, 5, 4]);
    assert_eq!((last(&two).incoming, last(&two).outgoing), (5, 2));
}

#[test]
fn follows_the_directors_switch_margin() {
    // The margin is the director's `directorMargin` (default 12), not a sensitivity dial.
    let mut cfg = DirectorConfig::default();
    assert_eq!(SlotRules::new(&cfg, 4).margin, 12.0);
    cfg.hysteresis.margin = 14.0;
    let calm = SlotRules::new(&cfg, 4);
    assert_eq!(calm.margin, 14.0);
    let o = Opts::default();
    let s = run_with(
        &SlotState::default(),
        &inp(0, &with(&BASE4, &[(4, 20.0)]), &o),
        &calm,
    );
    let s = run_with(&s, &inp(T0, &with(&BASE4, &[(4, 20.0)]), &o), &calm);
    let at =
        |score: f32| run_with(&s, &inp(T0 + 1000, &with(&BASE4, &[(4, score)]), &o), &calm).order;
    assert_eq!(at(43.0), [0, 1, 2, 3]);
    assert_eq!(at(44.0), [0, 1, 2, 4]);
}

// ---- protection and grace ----

#[test]
fn protects_a_newly_promoted_tile_for_20_s() {
    let o = Opts::default();
    let (s, t) = settled(
        &[
            (0, 60.0),
            (1, 50.0),
            (2, 40.0),
            (3, 30.0),
            (4, 20.0),
            (5, 10.0),
        ],
        &o,
    );
    let promoted = run(
        &s,
        &inp(
            t,
            &[
                (0, 60.0),
                (1, 50.0),
                (2, 40.0),
                (3, 30.0),
                (4, 45.0),
                (5, 10.0),
            ],
            &o,
        ),
    );
    assert_eq!(promoted.order, [0, 1, 2, 4]);
    // Tile 4 cools off right away and 5 heats up: 4 stays until its 20 s are up.
    let cool = [
        (0, 60.0),
        (1, 50.0),
        (2, 40.0),
        (3, 20.0),
        (4, 5.0),
        (5, 30.0),
    ];
    assert_eq!(
        run(&promoted, &inp(t + 19_999, &cool, &o)).order,
        [0, 1, 2, 4]
    );
    assert_eq!(
        run(&promoted, &inp(t + 20_000, &cool, &o)).order,
        [0, 1, 2, 5]
    );
}

#[test]
fn protects_every_tile_for_20_s_after_the_first_fill() {
    let o = Opts::default();
    let s = run(
        &SlotState::default(),
        &inp(0, &with(&BASE4, &[(4, 1.0)]), &o),
    );
    assert_eq!(
        run(&s, &inp(10_000, &with(&BASE4, &[(4, 99.0)]), &o)).order,
        [0, 1, 2, 3]
    );
}

#[test]
fn gives_a_tile_in_a_commercial_its_break_grace_then_lets_it_go() {
    let (s, t) = settled(&with(&BASE4, &[(4, 1.0)]), &Opts::default());
    let scores = [(0, 60.0), (1, 50.0), (2, 40.0), (3, 10.0), (4, 49.0)];
    let breaks = Opts {
        breaks: vec![(3, t)],
        ..Opts::default()
    };
    // Tile 3 is weakest and in a commercial: the challenger takes the next weakest instead.
    let during = run(&s, &inp(t + 60_000, &scores, &breaks));
    assert_eq!(during.order, [0, 1, 4, 3]);
    assert_eq!((last(&during).incoming, last(&during).outgoing), (4, 2));
    // With nothing else replaceable, the grace still holds until 180 s.
    let all = Opts {
        breaks: vec![(0, t), (1, t), (2, t), (3, t)],
        ..Opts::default()
    };
    assert_eq!(
        run(&s, &inp(t + 179_999, &scores, &all)).order,
        [0, 1, 2, 3]
    );
    assert_eq!(
        run(&s, &inp(t + 180_000, &scores, &all)).order,
        [0, 1, 2, 4]
    );
}

#[test]
fn keeps_a_final_the_user_chose_to_keep_watching() {
    let kept = Opts {
        kept: vec![3],
        ..Opts::default()
    };
    let (s, t) = settled(&[(0, 60.0), (1, 50.0), (2, 40.0), (3, 0.0)], &kept);
    let next = run(
        &s,
        &inp(
            t + 1000,
            &[(0, 60.0), (1, 50.0), (2, 40.0), (3, 0.0), (4, 49.0)],
            &kept,
        ),
    );
    assert_eq!(next.order, [0, 1, 4, 3]);
}

#[test]
fn replaces_an_unkept_final_with_any_game_that_clears_the_margin() {
    let o = Opts::default();
    let (s, t) = settled(&[(0, 60.0), (1, 50.0), (2, 40.0), (3, 0.0)], &o);
    let next = run(
        &s,
        &inp(
            t + 1000,
            &[(0, 60.0), (1, 50.0), (2, 40.0), (3, 0.0), (4, 8.0)],
            &o,
        ),
    );
    assert_eq!(next.order, [0, 1, 2, 4]);
}

// ---- pins and the listening tile ----

#[test]
fn never_demotes_a_pinned_tile() {
    let o = Opts::default();
    let scores = [(0, 60.0), (1, 50.0), (2, 40.0), (3, 10.0), (4, 1.0)];
    let (s, t) = settled(&scores, &o);
    let pinned = toggle_pin(&s, &inp(t, &scores, &o), &rules(), 3).unwrap();
    assert_eq!(pinned.pins, [3]);
    let next = run(
        &pinned,
        &inp(
            t + 1000,
            &[(0, 60.0), (1, 50.0), (2, 40.0), (3, 10.0), (4, 90.0)],
            &o,
        ),
    );
    assert_eq!(next.order, [0, 1, 4, 3]);
    assert_eq!(next.pins, [3]);
}

#[test]
fn allows_at_most_capacity_minus_one_pins_and_unpins() {
    let o = Opts::default();
    let scores = [(0, 60.0), (1, 50.0), (2, 40.0), (3, 10.0)];
    let (s, t) = settled(&scores, &o);
    let i = inp(t, &scores, &o);
    let mut p = s.clone();
    for x in [0, 1, 2] {
        p = toggle_pin(&p, &i, &rules(), x).unwrap();
    }
    assert_eq!(p.pins, [0, 1, 2]);
    assert_eq!(toggle_pin(&p, &i, &rules(), 3), Err(SlotRefusal::PinLimit));
    assert_eq!(toggle_pin(&p, &i, &rules(), 1).unwrap().pins, [0, 2]);
    assert_eq!(toggle_pin(&s, &i, &rules(), 7), Err(SlotRefusal::NotShown));
}

#[test]
fn never_demotes_the_listening_tile_however_weak() {
    let o = Opts {
        listening: Some(3),
        ..Opts::default()
    };
    let (s, t) = settled(&[(0, 60.0), (1, 50.0), (2, 40.0), (3, 1.0), (4, 1.0)], &o);
    let next = run(
        &s,
        &inp(
            t + 1000,
            &[(0, 60.0), (1, 50.0), (2, 40.0), (3, 1.0), (4, 99.0)],
            &o,
        ),
    );
    assert!(next.order.contains(&3));
    assert_eq!((last(&next).incoming, last(&next).outgoing), (4, 2));
}

// ---- director cuts (forced promotions) ----

#[test]
fn brings_a_big_moment_cut_in_at_once_past_margin_and_protection() {
    let scores = with(&BASE4, &[(4, 5.0)]);
    let s = run(&SlotState::default(), &inp(0, &scores, &lp(0, 0)));
    // 2 s later (every tile still protected) the engine cuts to tile 4 before the stream shows it.
    let cut = run(&s, &inp(2_000, &scores, &lp(4, 4)));
    assert_eq!(cut.order, [0, 1, 2, 4]);
    let p = last(&cut);
    assert_eq!(
        (p.kind, p.incoming, p.outgoing),
        (PromotionKind::Program, 4, 3)
    );
    assert_eq!(cut.promoted_at[&4], 2_000);
}

#[test]
fn prefers_a_replaceable_victim_for_a_cut() {
    let o = lp(0, 0);
    let (s, t) = settled(&with(&BASE4, &[(4, 1.0), (5, 1.0)]), &o);
    let hot = with(&BASE4, &[(4, 45.0), (5, 1.0)]);
    let promoted = run(&s, &inp(t, &hot, &o)); // 4 in (protected), 3 out
    assert_eq!(promoted.order, [0, 1, 2, 4]);
    let cut = run(&promoted, &inp(t + 1000, &hot, &lp(5, 5)));
    // 4 is the weakest shown but protected; 2 is the weakest replaceable.
    assert_eq!(cut.order, [0, 1, 5, 4]);
    assert_eq!(
        (last(&cut).kind, last(&cut).outgoing),
        (PromotionKind::Program, 2)
    );
}

#[test]
fn labels_an_audio_move_to_an_off_screen_game_as_a_listening_promotion() {
    let scores = with(&BASE4, &[(4, 1.0)]);
    let (s, t) = settled(&scores, &lp(0, 0));
    let next = run(&s, &inp(t + 1000, &scores, &lp(4, 0)));
    let p = last(&next);
    assert_eq!(
        (p.kind, p.incoming, p.outgoing),
        (PromotionKind::Listening, 4, 3)
    );
}

#[test]
fn a_cut_does_not_bring_back_a_tile_the_user_removed() {
    let scores = with(&BASE4, &[(4, 1.0)]);
    let o = lp(0, 0);
    let (s, t) = settled(&scores, &o);
    let removed = remove(&s, &inp(t, &scores, &o), &rules(), 3).unwrap();
    assert_eq!(removed.removed[&3], t + rules().remove_ms);
    let filled = run(&removed, &inp(t, &scores, &o));
    assert_eq!(filled.order, [0, 1, 2, 4]);
    let cut = run(&filled, &inp(t + 1000, &scores, &lp(3, 3)));
    assert!(!cut.order.contains(&3), "{:?}", cut.order);
    let later = run(&cut, &inp(t + rules().remove_ms, &scores, &lp(3, 3)));
    assert!(later.order.contains(&3), "{:?}", later.order);
}

#[test]
fn a_swapped_out_tile_comes_back_for_a_cut_after_its_protection() {
    let o = lp(0, 0);
    let (s, t) = settled(&SIX, &o);
    let sw = swap(&s, &inp(t, &SIX, &o), &rules(), 1, 5).unwrap();
    assert_eq!(sw.removed[&1], t + rules().protect_ms);
    let early = run(&sw, &inp(t + 1000, &SIX, &lp(1, 1)));
    assert!(!early.order.contains(&1), "{:?}", early.order);
    let cut = run(&early, &inp(t + rules().protect_ms, &SIX, &lp(1, 1)));
    assert!(cut.order.contains(&1), "{:?}", cut.order);
    assert_eq!(
        (last(&cut).kind, last(&cut).incoming),
        (PromotionKind::Program, 1)
    );
}

// Dec 9 audit E1: the other `protect_ms` suppressions never hold back a cut.

#[test]
fn a_cut_victim_comes_back_for_a_cut_inside_its_protection() {
    let o = lp(0, 0);
    let scores = with(&BASE4, &[(4, 1.0)]);
    let s = run(&SlotState::default(), &inp(0, &scores, &o));
    let cut = run(&s, &inp(1000, &scores, &lp(4, 4)));
    let victim = last(&cut).outgoing;
    assert!(suppressed(&cut, victim, 2000));
    let back = run(&cut, &inp(2000, &scores, &lp(victim, victim)));
    assert!(back.order.contains(&victim), "{:?}", back.order);
}

#[test]
fn an_add_victim_comes_back_for_a_cut_inside_its_protection() {
    let o = lp(0, 0);
    let full = run(&SlotState::default(), &inp(0, &SIX, &o));
    let added = add(&full, &inp(10, &SIX, &o), &rules(), 5).unwrap();
    let victim = last(&added).outgoing;
    assert!(suppressed(&added, victim, 20));
    let back = run(&added, &inp(20, &SIX, &lp(victim, victim)));
    assert!(back.order.contains(&victim), "{:?}", back.order);
}

#[test]
fn a_stream_that_left_unplayable_holds_back_a_cut() {
    let o = lp(0, 0);
    let (s, t) = settled(&SIX, &o);
    let mut left = s.clone();
    left.order.retain(|x| *x != 3);
    left.left_unplayable.insert(3, t + rules().remove_ms);
    let held = run(&left, &inp(t + 1000, &SIX, &lp(3, 3)));
    assert!(!held.order.contains(&3), "{:?}", held.order);
    let later = run(&held, &inp(t + rules().remove_ms, &SIX, &lp(3, 3)));
    assert!(later.order.contains(&3), "{:?}", later.order);
    assert!(later.left_unplayable.is_empty());
}

// ---- Keep ----

const BEFORE: [(u8, f32); 5] = [(0, 60.0), (1, 50.0), (2, 40.0), (3, 30.0), (4, 1.0)];
const HOT: [(u8, f32); 5] = [(0, 60.0), (1, 50.0), (2, 40.0), (3, 30.0), (4, 45.0)];

#[test]
fn keep_reverts_a_margin_promotion_and_keeps_the_incoming_game_off_for_the_window() {
    let o = Opts::default();
    let (s, t) = settled(&BEFORE, &o);
    let promoted = run(&s, &inp(t, &HOT, &o));
    let id = last(&promoted).id;
    let kept = keep(&promoted, &inp(t + 3000, &HOT, &o), &rules(), id).unwrap();
    assert_eq!(kept.order, [0, 1, 2, 3]);
    assert!(kept.last.is_none());
    assert_eq!(kept.suppressed[&4], t + 3000 + rules().protect_ms);
    // The swap does not recur during the window…
    assert_eq!(
        run(&kept, &inp(t + 3000 + 19_999, &HOT, &o)).order,
        [0, 1, 2, 3]
    );
    // …and may once it ends (the kept tile's own protection ends at the same moment).
    let later = run(&kept, &inp(t + 3000 + 20_000, &HOT, &o));
    assert_eq!(later.order, [0, 1, 2, 4]);
    assert!(last(&later).id > id);
}

#[test]
fn keep_after_a_cut_keeps_the_program_and_makes_room_with_the_weakest_unpinned_tile() {
    let (s, t) = settled(&BEFORE, &lp(0, 0));
    let cut = run(&s, &inp(t, &BEFORE, &lp(4, 4)));
    assert_eq!(cut.order, [0, 1, 2, 4]);
    let o = lp(4, 4);
    let pinned = toggle_pin(&cut, &inp(t, &BEFORE, &o), &rules(), 2).unwrap();
    let kept = keep(
        &pinned,
        &inp(t + 1000, &BEFORE, &o),
        &rules(),
        last(&cut).id,
    )
    .unwrap();
    assert_eq!(kept.order, [0, 3, 2, 4]);
    assert_eq!(kept.suppressed[&1], t + 1000 + rules().protect_ms);
}

#[test]
fn keep_refuses_a_stale_keep() {
    let o = Opts::default();
    let (s, t) = settled(&BEFORE, &o);
    let promoted = run(&s, &inp(t, &HOT, &o));
    let id = last(&promoted).id;
    let r = rules();
    assert_eq!(
        keep(&promoted, &inp(t + 1000, &HOT, &o), &r, id + 1),
        Err(SlotRefusal::Expired)
    );
    assert_eq!(
        keep(&promoted, &inp(t + 20_001, &HOT, &o), &r, id),
        Err(SlotRefusal::Expired)
    );
    let gone_scores = [(0, 60.0), (1, 50.0), (2, 40.0), (4, 45.0)];
    let gone = run(&promoted, &inp(t + 1000, &gone_scores, &o));
    assert_eq!(
        keep(&gone, &inp(t + 1000, &gone_scores, &o), &r, id),
        Err(SlotRefusal::Expired)
    );
}

#[test]
fn keep_has_no_room_when_the_only_other_screens_are_pinned() {
    let (s, t) = settled(&BEFORE, &lp(0, 0));
    let i = inp(t, &BEFORE, &lp(0, 0));
    let mut p = s.clone();
    for x in [1, 2] {
        p = toggle_pin(&p, &i, &rules(), x).unwrap();
    }
    let cut = run(&p, &inp(t, &BEFORE, &lp(4, 4)));
    assert_eq!(cut.order, [0, 1, 2, 4], "3 was the only unpinned tile");
    // 4 holds the audio and the program, so it stays; with 0 pinned too, nothing can make room.
    let pinned_all = toggle_pin(&cut, &inp(t + 1, &BEFORE, &lp(4, 4)), &rules(), 0).unwrap();
    assert_eq!(
        keep(
            &pinned_all,
            &inp(t + 1, &BEFORE, &lp(4, 4)),
            &rules(),
            last(&cut).id
        ),
        Err(SlotRefusal::NoRoom)
    );
}

// ---- capacity ----

#[test]
fn drops_to_the_listening_tile_pins_and_the_best_when_capacity_shrinks() {
    let o = lp(3, 3);
    let (s, t) = settled(&BASE4, &o);
    let pinned = toggle_pin(&s, &inp(t, &BASE4, &o), &rules(), 2).unwrap();
    let two = run_with(&pinned, &inp(t + 1000, &BASE4, &o), &cap(2));
    assert_eq!(
        two.order,
        [3, 2],
        "screen order kept (3 came first as the audio tile)"
    );
    assert_eq!(two.pins, [2]);
    let one = run_with(&two, &inp(t + 2000, &BASE4, &o), &cap(1));
    assert_eq!(one.order, [3]);
    assert!(one.pins.is_empty());
}

#[test]
fn refills_when_capacity_grows() {
    let scores = [(0, 60.0), (1, 50.0), (2, 40.0)];
    let o = Opts::default();
    let one = run_with(&SlotState::default(), &inp(0, &scores, &o), &cap(1));
    assert_eq!(one.order, [0]);
    assert_eq!(run(&one, &inp(1000, &scores, &o)).order, [0, 1, 2]);
}

// ---- user actions ----

const SIX: [(u8, f32); 6] = [
    (0, 60.0),
    (1, 50.0),
    (2, 40.0),
    (3, 30.0),
    (4, 20.0),
    (5, 10.0),
];

#[test]
fn remove_takes_any_tile_refills_and_keeps_the_removed_game_off() {
    let o = lp(0, 0);
    let (s, t) = settled(&SIX, &o);
    let r = rules();
    // The audio tile and the program too, and they stay off although they are still required.
    for o in [lp(0, 1), lp(1, 0), lp(0, 0)] {
        let gone = remove(&s, &inp(t, &SIX, &o), &r, 0).unwrap();
        assert_eq!(run(&gone, &inp(t, &SIX, &o)).order, [1, 2, 3, 4]);
    }
    assert_eq!(
        remove(&s, &inp(t, &SIX, &o), &r, 5),
        Err(SlotRefusal::NotShown)
    );
    let removed = remove(&s, &inp(t, &SIX, &o), &r, 1).unwrap();
    let filled = run(&removed, &inp(t, &SIX, &o));
    assert_eq!(filled.order, [0, 2, 3, 4]);
    let hotter = with(&SIX, &[(1, 99.0)]);
    assert!(!run(&filled, &inp(t + 100_000, &hotter, &o))
        .order
        .contains(&1));
    assert!(run(&filled, &inp(t + r.remove_ms + 1, &hotter, &o))
        .order
        .contains(&1));
}

#[test]
fn trade_swaps_two_shown_screens_and_changes_nothing_else() {
    // Program 0 holds the audio; pin 2 so a pin has to survive the trade.
    let o = lp(0, 0);
    let (s, t) = settled(&SIX, &o);
    let mut s = toggle_pin(&s, &inp(t, &SIX, &o), &rules(), 2).unwrap();
    s.last = None;
    assert_eq!(s.order, [0, 1, 2, 3]);
    let traded = trade(&s, 0, 3).unwrap();
    assert_eq!(traded.order, [3, 1, 2, 0]);
    assert_eq!(traded.pins, s.pins);
    assert_eq!(traded.suppressed, s.suppressed);
    assert_eq!(traded.promoted_at, s.promoted_at);
    assert!(traded.last.is_none(), "a trade is no promotion");
    // The next step keeps the user's arrangement.
    assert_eq!(run(&traded, &inp(t + 1, &SIX, &o)).order, [3, 1, 2, 0]);
    assert_eq!(trade(&s, 1, 5), Err(SlotRefusal::NotShown));
    assert_eq!(trade(&s, 9, 1), Err(SlotRefusal::NotShown));
    assert_eq!(trade(&s, 1, 1), Err(SlotRefusal::AlreadyShown));
}

#[test]
fn swap_puts_the_game_in_that_screen_protects_it_and_keeps_the_old_one_off() {
    let o = lp(0, 0);
    let (s, t) = settled(&SIX, &o);
    let i = inp(t, &SIX, &o);
    let r = rules();
    assert_eq!(swap(&s, &i, &r, 0, 5).unwrap().order, [5, 1, 2, 3]);
    assert_eq!(swap(&s, &i, &r, 1, 2), Err(SlotRefusal::AlreadyShown));
    assert_eq!(swap(&s, &i, &r, 1, 9), Err(SlotRefusal::NotPlayable));
    let sw = swap(&s, &i, &r, 1, 5).unwrap();
    assert_eq!(sw.order, [0, 5, 2, 3]);
    let p = last(&sw);
    assert_eq!(
        (p.kind, p.incoming, p.outgoing),
        (PromotionKind::Manual, 5, 1)
    );
    assert_eq!(sw.promoted_at[&5], t);
    assert_eq!(sw.removed[&1], t + r.protect_ms);
    // 5 is weakest but protected; 1 is hot but was swapped out.
    assert_eq!(
        run(&sw, &inp(t + 10_000, &with(&SIX, &[(1, 99.0)]), &o)).order,
        [0, 5, 2, 3]
    );
}

#[test]
fn add_takes_a_free_screen_else_the_weakest_unpinned_tile_even_if_it_is_new() {
    let o = lp(0, 0);
    let r = rules();
    let fresh = run(
        &SlotState::default(),
        &inp(0, &[(0, 60.0), (1, 50.0), (2, 40.0)], &o),
    );
    let i = inp(10, &[(0, 60.0), (1, 50.0), (2, 40.0), (4, 1.0)], &o);
    assert_eq!(add(&fresh, &i, &r, 4).unwrap().order, [0, 1, 2, 4]);
    let full = run(&SlotState::default(), &inp(0, &SIX, &o)); // all protected
    let pinned = toggle_pin(&full, &inp(10, &SIX, &o), &r, 3).unwrap();
    let added = add(&pinned, &inp(10, &SIX, &o), &r, 5).unwrap();
    assert_eq!(added.order, [0, 1, 5, 3]);
    assert_eq!(added.suppressed[&2], 10 + r.protect_ms);
    assert_eq!(
        add(&full, &inp(10, &SIX, &o), &r, 2),
        Err(SlotRefusal::AlreadyShown)
    );
}

// ---- reading the state ----

#[test]
fn reports_the_cut_line_the_next_game_and_why_tiles_are_safe() {
    let o = lp(0, 1);
    let scores = with(&BASE4, &[(4, 20.0)]);
    let (s, t) = settled(&scores, &o);
    let p = toggle_pin(&s, &inp(t, &scores, &o), &rules(), 2).unwrap();
    let info = insight(&p, &inp(t, &scores, &o), &rules());
    assert_eq!(info.cut_line, Some(38.0));
    assert_eq!(
        info.next,
        Some(SlotNext {
            tile: 4,
            score: 20.0
        })
    );
    assert_eq!(
        info.guards,
        BTreeMap::from([
            (0, SlotGuard::Listening),
            (1, SlotGuard::Program),
            (2, SlotGuard::Pinned)
        ])
    );
}

#[test]
fn forgets_times_from_an_engine_run_that_restarted_its_clock() {
    // E4: promotedAt, suppressions and the toast all go.
    let scores = with(&BASE4, &[(4, 20.0)]);
    let o = Opts::default();
    let (s, t) = settled(&scores, &o);
    let removed = remove(&s, &inp(t, &scores, &o), &rules(), 3).unwrap();
    let mut s = run(&removed, &inp(t, &scores, &o));
    s.last = Some(Promotion {
        id: 9,
        at: t,
        kind: PromotionKind::Margin,
        incoming: 4,
        outgoing: 3,
    });
    let restarted = run(&s, &inp(500, &scores, &o));
    assert!(restarted.promoted_at.values().all(|at| *at <= 500));
    assert!(
        restarted.suppressed.is_empty(),
        "{:?}",
        restarted.suppressed
    );
    assert!(restarted.last.is_none());
    assert_eq!(restarted.last_now, Some(500));
}

// ---- scores ----

fn breakdown(total: f32) -> FeatureBreakdown {
    FeatureBreakdown {
        situation: 60.0,
        sport_weight: 1.0,
        playoff: 1.0,
        liveness: 1.0,
        content: 0.75,
        user_team: 0.0,
        user_sport: 0.0,
        anticipation: 0.0,
        swing: 0.0,
        upset_ranked: 0.0,
        high_implication: 0.0,
        imminent: 0.0,
        user_multiplier: 1.0,
        total,
    }
}

fn row(content: ContentType, score: f32, excluded: bool, state: BreakState) -> TileScore {
    TileScore {
        tile: 0,
        game_id: "g".into(),
        matchup: "A–B".into(),
        score,
        reason: Reason::BestAvailable,
        reason_text: String::new(),
        content,
        anticipation: false,
        garbage: false,
        excluded,
        break_state: state,
        breakdown: breakdown(score),
        moment_next: false,
        moment_play_at: None,
    }
}

#[test]
fn counts_unknown_content_as_live_and_keeps_other_discounts() {
    let live = Some(GameStatus::InProgress);
    let r = row(ContentType::Unknown, 45.0, false, BreakState::Live);
    assert_eq!(slot_score(Some(&r), live), 60.0);
    let replay = row(
        ContentType::HighlightOrReplay,
        27.0,
        false,
        BreakState::Live,
    );
    assert_eq!(slot_score(Some(&replay), live), 27.0);
    assert_eq!(slot_score(None, live), 0.0);
}

#[test]
fn e1_an_excluded_break_row_keeps_its_breakdown_score() {
    // The director excludes these rows from cuts; the phone still sees what the game is worth.
    let live = Some(GameStatus::InProgress);
    for state in [
        BreakState::LikelyBreak,
        BreakState::Break,
        BreakState::Halftime,
        BreakState::Intermission,
        BreakState::Delay,
        BreakState::Live, // a return the next check hasn't confirmed yet
    ] {
        let r = row(ContentType::Unknown, 45.0, true, state);
        assert_eq!(slot_score(Some(&r), live), 60.0, "{state:?}");
        let known = row(ContentType::LiveGameplay, 45.0, true, state);
        assert_eq!(slot_score(Some(&known), live), 45.0, "{state:?}");
    }
}

#[test]
fn e1_only_games_not_on_score_zero() {
    let r = row(ContentType::LiveGameplay, 45.0, true, BreakState::Live);
    for status in [
        GameStatus::Scheduled,
        GameStatus::Postponed,
        GameStatus::Final,
    ] {
        assert_eq!(slot_score(Some(&r), Some(status)), 0.0, "{status:?}");
    }
    let fin = row(ContentType::LiveGameplay, 45.0, true, BreakState::Final);
    assert_eq!(slot_score(Some(&fin), Some(GameStatus::InProgress)), 0.0);
    assert_eq!(
        slot_score(Some(&r), Some(GameStatus::Halftime)),
        45.0,
        "halftime is a break, not a final"
    );
}

// ---- E1: break start and return, synthetic inputs ----

#[test]
fn e1_a_likely_break_starts_the_grace_at_once() {
    // Tile 3 goes to likely break (a touchdown's try): no replacement before the grace ends,
    // however hot the waiting game is.
    let (s, t) = settled(&with(&BASE4, &[(4, 1.0)]), &Opts::default());
    let hot = with(&BASE4, &[(4, 99.0)]);
    let likely = Opts {
        breaks: vec![(0, t), (1, t), (2, t), (3, t)],
        ..Opts::default()
    };
    assert_eq!(run(&s, &inp(t + 1_000, &hot, &likely)).order, [0, 1, 2, 3]);
    assert_eq!(
        run(&s, &inp(t + 180_000, &hot, &likely)).order,
        [0, 1, 2, 4]
    );
}

#[test]
fn e1_an_unconfirmed_return_keeps_its_screen() {
    let (s, t) = settled(&with(&BASE4, &[(4, 1.0)]), &Opts::default());
    let hot = with(&BASE4, &[(3, 30.0), (4, 99.0)]);
    let all_back = Opts {
        returning: vec![(0, t), (1, t), (2, t), (3, t)],
        ..Opts::default()
    };
    // Back from the commercial, the next check hasn't agreed yet: kept.
    let held = run(&s, &inp(t + 2_000, &hot, &all_back));
    assert_eq!(held.order, [0, 1, 2, 3]);
    assert_eq!(
        insight(&held, &inp(t + 2_000, &hot, &all_back), &rules()).guards[&3],
        SlotGuard::Returning
    );
    // Confirmed (live again): an ordinary tile with its real score.
    assert_eq!(
        run(&s, &inp(t + 2_000, &hot, &Opts::default())).order,
        [0, 1, 2, 4]
    );
    // Never confirmed: the return grace runs out.
    assert_eq!(
        run(&s, &inp(t + 30_000, &hot, &all_back)).order,
        [0, 1, 2, 4]
    );
}

// ---- E3: the program and the audio tile are on screen ----

#[test]
fn e3_capacity_2_one_pin_listening_not_program_shows_both() {
    let scores = with(&BASE4, &[(4, 5.0)]);
    let o = lp(0, 0);
    let (s, t) = settled(&scores, &o);
    let two = run_with(&s, &inp(t, &scores, &o), &cap(2));
    let pinned = toggle_pin(&two, &inp(t, &scores, &o), &cap(2), 1).unwrap();
    assert_eq!(
        (pinned.order.clone(), pinned.pins.clone()),
        (vec![0, 1], vec![1])
    );
    // The user moves the audio to 0 and the director features 4 (director off: L ≠ P).
    let next = run_with(&pinned, &inp(t + 1000, &scores, &lp(0, 4)), &cap(2));
    assert_eq!(sorted(next.order.clone()), [0, 4]);
    assert!(next.pins.is_empty(), "the pin gave way for the program");
    assert_eq!(last(&next).kind, PromotionKind::Program);
    // Pinning the audio tile costs no extra screen; pinning the program too would leave the
    // director no screen, so it is refused.
    let i = inp(t + 1000, &scores, &lp(0, 4));
    let audio_pinned = toggle_pin(&next, &i, &cap(2), 0).unwrap();
    assert_eq!(
        toggle_pin(&audio_pinned, &i, &cap(2), 4),
        Err(SlotRefusal::PinLimit)
    );
}

#[test]
fn e3_capacity_4_three_pins_listening_not_program_shows_both() {
    let scores = with(&BASE4, &[(4, 99.0)]);
    let o = lp(0, 0);
    let (s, t) = settled(&with(&BASE4, &[(4, 1.0)]), &o);
    let mut p = s.clone();
    for x in [1, 2, 3] {
        p = toggle_pin(&p, &inp(t, &BASE4, &o), &rules(), x).unwrap();
    }
    assert_eq!(p.pins, [1, 2, 3]);
    let next = run(&p, &inp(t + 1000, &scores, &lp(0, 4)));
    assert!(
        next.order.contains(&0) && next.order.contains(&4),
        "{:?}",
        next.order
    );
    assert_eq!(next.pins.len(), 2, "the weakest pin gave way");
    assert!(!next.pins.contains(&3));
    // Every screen besides the audio tile and the program is pinned: the audio tile may be
    // pinned (it is on screen anyway), the program can't (the director keeps one screen).
    let i = inp(t + 1000, &scores, &lp(0, 4));
    let free = next
        .order
        .iter()
        .copied()
        .find(|x| !next.pins.contains(x) && *x != 0 && *x != 4);
    assert!(free.is_none(), "{:?}", next);
    let audio_pinned = toggle_pin(&next, &i, &rules(), 0).unwrap();
    assert_eq!(
        toggle_pin(&audio_pinned, &i, &rules(), 4),
        Err(SlotRefusal::PinLimit)
    );
}

#[test]
fn e3_capacity_1_shows_the_listening_tile() {
    // Documented choice: one screen shows the game you're hearing. With the director on the
    // audio follows the program, so the two are the same tile.
    let scores = with(&BASE4, &[(4, 5.0)]);
    let one = run_with(&SlotState::default(), &inp(0, &scores, &lp(2, 4)), &cap(1));
    assert_eq!(one.order, [2]);
    let follow = run_with(&one, &inp(1000, &scores, &lp(4, 2)), &cap(1));
    assert_eq!(follow.order, [4]);
    assert_eq!(last(&follow).kind, PromotionKind::Listening);
    let both = run_with(&follow, &inp(2000, &scores, &lp(1, 1)), &cap(1));
    assert_eq!(both.order, [1]);
    assert_eq!(last(&both).kind, PromotionKind::Program);
}

// ---- E4: suppressions survive blips ----

#[test]
fn e4_a_removed_tile_stays_off_through_a_stream_blip() {
    let o = lp(0, 0);
    let (s, t) = settled(&SIX, &o);
    let removed = remove(&s, &inp(t, &SIX, &o), &rules(), 3).unwrap();
    let filled = run(&removed, &inp(t, &SIX, &o));
    assert_eq!(filled.order, [0, 1, 2, 4]);
    // Tile 3's stream blips (no source for a step)…
    let blip: Vec<(u8, f32)> = SIX.iter().copied().filter(|(x, _)| *x != 3).collect();
    let gone = run(&filled, &inp(t + 1000, &blip, &o));
    assert!(gone.removed.contains_key(&3));
    // …and comes back hotter, still inside the remove window: it stays off.
    let back = run(&gone, &inp(t + 2000, &with(&SIX, &[(3, 99.0)]), &o));
    assert!(!back.order.contains(&3), "{:?}", back.order);
}

#[test]
fn e4_a_restart_with_nothing_on_screen_clears_old_deadlines() {
    let mut s = SlotState::default();
    s.suppressed.insert(3, 10_000_000);
    s.removed.insert(2, 10_000_000);
    s.last_now = Some(9_000_000);
    let restarted = run(&s, &inp(1_000, &SIX, &lp(0, 0)));
    assert!(restarted.suppressed.is_empty() && restarted.removed.is_empty());
    assert!(restarted.order.contains(&3), "{:?}", restarted.order);
    // A deadline from another clock is caught even without a stored step time.
    let mut t = SlotState::default();
    t.suppressed.insert(3, 10_000_000);
    assert!(run(&t, &inp(1_000, &SIX, &lp(0, 0))).suppressed.is_empty());
}

#[test]
fn e4_suppressions_stay_bounded() {
    let mut s = SlotState::default();
    for t in 0..=255u8 {
        s.suppressed.insert(t, 5_000);
    }
    let next = run(&s, &inp(1_000, &SIX, &lp(0, 0)));
    assert!(
        next.suppressed.len() <= MAX_TILES,
        "{}",
        next.suppressed.len()
    );
}

// ---- E5: a cut keeps its toast ----

#[test]
fn e5_a_cut_and_a_waiting_game_in_one_step_keep_the_cuts_toast() {
    let o = lp(0, 0);
    let (s, t) = settled(&with(&BASE4, &[(4, 1.0), (5, 1.0)]), &o);
    // Same step: the engine cuts to 5, and 4 jumps past the margin.
    let next = run(
        &s,
        &inp(t + 1000, &with(&BASE4, &[(4, 95.0), (5, 1.0)]), &lp(5, 5)),
    );
    assert_eq!(last(&next).kind, PromotionKind::Program);
    assert_eq!(next.seq, s.seq + 1);
    let changed = s
        .order
        .iter()
        .zip(&next.order)
        .filter(|(a, b)| a != b)
        .count();
    assert_eq!(changed, 1, "{:?} → {:?}", s.order, next.order);
    // The margin promotion waits for the next step.
    let after = run(
        &next,
        &inp(t + 2000, &with(&BASE4, &[(4, 95.0), (5, 1.0)]), &lp(5, 5)),
    );
    assert_eq!(last(&after).kind, PromotionKind::Margin);
}

#[test]
fn e5_a_protected_tile_that_gave_way_to_a_cut_does_not_bounce_back() {
    let o = lp(0, 0);
    // Everything just came on (protected): the cut takes the weakest unpinned tile.
    let scores = with(&BASE4, &[(4, 1.0)]);
    let s = run(&SlotState::default(), &inp(0, &scores, &o));
    let cut = run(&s, &inp(1000, &scores, &lp(4, 4)));
    let victim = last(&cut).outgoing;
    assert_eq!(cut.suppressed[&victim], 1000 + rules().protect_ms);
}

// ---- the layer as the engine holds it ----

#[test]
fn the_layer_is_off_until_configured_and_refuses_actions() {
    let mut l = SlotLayer::default();
    assert!(!l.enabled());
    assert_eq!(
        l.act(0, &DirectorConfig::default(), SlotAction::Pin { tile: 0 }),
        Err(SlotRefusal::Off)
    );
    l.configure(9, [1, 200]);
    assert!(l.enabled());
    assert_eq!(l.capacity, Some(4));
    assert_eq!(l.unplayable, BTreeSet::from([1]));
    l.configure(0, []);
    assert_eq!(l, SlotLayer::default());
}

#[test]
fn refusals_have_text() {
    for r in [
        SlotRefusal::NotShown,
        SlotRefusal::AlreadyShown,
        SlotRefusal::NotPlayable,
        SlotRefusal::PinLimit,
        SlotRefusal::Expired,
        SlotRefusal::NoRoom,
        SlotRefusal::Off,
    ] {
        assert!(!r.message().is_empty());
    }
}

// ---- E1 on the real engine: rows exactly as the director and break detector set them ----

mod real {
    use super::super::*;
    use crate::data::PlaysUpdate;
    use crate::director::auto_layout::in_play;
    use crate::engine::{Command, Engine, EngineConfig, EngineMode, TileSource};
    use crate::model::test_support::game;
    use crate::model::{
        DetectionMode, Game, GameStatus, Play, PlayType, Side, SourceKind, Tile, WinProb,
    };
    use std::collections::BTreeMap;

    fn tile(i: u8) -> Tile {
        Tile {
            game_id: Some(format!("g{i}")),
            matched_by: Some("schedule".into()),
            delay_ms: 0,
            detection: DetectionMode::DataAndScorebug,
            ..Tile::new(i)
        }
    }

    fn source(i: u8) -> TileSource {
        TileSource {
            id: format!("src-{i}"),
            label: format!("Stream {}", i + 1),
            type_label: "HLS stream URL".into(),
            detail: String::new(),
            kind: SourceKind::StreamUrl {
                url: format!("http://example.invalid/{i}.m3u8"),
                headers: vec![],
            },
        }
    }

    /// Five live fictional games; game 0 is a close fourth quarter, 4 is the quietest.
    fn games() -> Vec<Game> {
        (0..5u8)
            .map(|i| {
                let mut g = game(&format!("g{i}"));
                g.period = match i {
                    0 => 4,
                    1 | 2 => 3,
                    3 => 2,
                    _ => 1,
                };
                g.clock_secs = 300 + u32::from(i) * 60;
                g.home_score = 14;
                g.away_score = 14 - u16::from(i) * 3;
                g.win_prob = Some(WinProb::new(0.5 + f32::from(i) * 0.08));
                g.situation.possession = Some(Side::Away);
                g.situation.down = Some(1);
                g.situation.distance = Some(10);
                g.situation.yards_to_goal = Some(60);
                g
            })
            .collect()
    }

    /// The engine with the director pinned on tile 0 (so the program holds still) and the phone's
    /// four screens on. Returns the engine and the first snapshot.
    fn phone() -> (Engine, crate::engine::UiSnapshot) {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        let sources: BTreeMap<u8, TileSource> = (0..5).map(|i| (i, source(i))).collect();
        e.set_tiles((0..5).map(tile).collect(), sources);
        e.ingest_scoreboard(0, games());
        e.tick(0);
        assert!(e.command(0, Command::TogglePin { tile: 0 }).ok);
        assert!(
            e.command(
                0,
                Command::SetSlots {
                    capacity: 4,
                    unplayable: vec![]
                }
            )
            .ok
        );
        let s = e.tick(1_000);
        let v = s.slots.as_ref().expect("slots on");
        assert_eq!(s.featured, Some(0));
        assert_eq!(v.order.len(), 4);
        assert!(!v.order.contains(&4), "game 4 is the quietest: {:?}", v);
        (e, s)
    }

    fn score_of(s: &crate::engine::UiSnapshot, t: u8) -> f32 {
        s.slots
            .as_ref()
            .unwrap()
            .candidates
            .iter()
            .find(|c| c.tile == t)
            .unwrap()
            .score
    }

    /// The margin that the buggy layer (excluded = 0) would have crossed with tile 4, and the
    /// real scores don't: in (S4 − S3, S4].
    fn tight_margin(e: &mut Engine, s: &crate::engine::UiSnapshot, weakest: u8) {
        let s4 = score_of(s, 4);
        let sw = score_of(s, weakest);
        assert!(
            s4 > 0.0 && sw > 0.0,
            "real scores: tile 4 {s4}, tile {weakest} {sw}"
        );
        e.director.cfg.hysteresis.margin = s4;
    }

    fn weakest_shown(s: &crate::engine::UiSnapshot) -> u8 {
        let v = s.slots.as_ref().unwrap();
        *v.order
            .iter()
            .filter(|t| **t != 0)
            .min_by(|a, b| {
                score_of(s, **a)
                    .partial_cmp(&score_of(s, **b))
                    .unwrap()
                    .then(b.cmp(a))
            })
            .unwrap()
    }

    fn row(s: &crate::engine::UiSnapshot, t: u8) -> &TileScore {
        s.scores.iter().find(|r| r.tile == t).unwrap()
    }

    fn shown(s: &crate::engine::UiSnapshot) -> &[u8] {
        &s.slots.as_ref().unwrap().order
    }

    fn guard(s: &crate::engine::UiSnapshot, t: u8) -> Option<SlotGuard> {
        s.slots.as_ref().unwrap().guards.get(&t).copied()
    }

    #[test]
    fn a_touchdown_likely_break_does_not_drop_the_game_that_scored() {
        let (mut e, s) = phone();
        let w = weakest_shown(&s);
        tight_margin(&mut e, &s, w);
        // Protection over, nothing moves on the real scores.
        let s = e.tick(60_000);
        assert!(shown(&s).contains(&w));
        // Tile w's game scores a touchdown: the try puts it in a likely break.
        let mut g = games()[usize::from(w)].clone();
        g.away_score += 6;
        let td = Play {
            id: "td".into(),
            game_id: g.id.clone(),
            seq: 1,
            period: g.period,
            clock_secs: g.clock_secs,
            play_type: PlayType::Touchdown,
            offense: Some(Side::Away),
            down: Some(1),
            distance: Some(10),
            yards_to_goal: Some(0),
            home_score: g.home_score,
            away_score: g.away_score,
            text: "Touchdown".into(),
            wallclock: Some(61_000),
            change_of_possession: false,
        };
        let mut pat = td.clone();
        pat.id = "pat".into();
        pat.seq = 2;
        pat.play_type = PlayType::ExtraPoint;
        pat.away_score += 1;
        pat.wallclock = Some(70_000);
        pat.text = "Extra point good".into();
        e.ingest_plays(
            61_000,
            &g.id,
            PlaysUpdate {
                plays: vec![td],
                ..Default::default()
            },
        );
        // The celebration and the try stay live.
        let s = e.tick(62_000);
        assert_eq!(row(&s, w).break_state, BreakState::Live);
        e.ingest_plays(
            70_000,
            &g.id,
            PlaysUpdate {
                plays: vec![pat],
                ..Default::default()
            },
        );
        // Then the score + PAT window opens: a likely break on the tile that just scored.
        let mut at = 70_000;
        loop {
            at += 1_000;
            let s = e.tick(at);
            assert!(shown(&s).contains(&w), "tile {w} dropped at {at}");
            if row(&s, w).break_state == BreakState::LikelyBreak {
                break;
            }
            assert!(at < 300_000, "no likely break after the try");
        }
        let start = at;
        for at in [start, start + 30_000, start + 170_000] {
            let s = e.tick(at);
            let r = row(&s, w);
            assert_eq!(r.break_state, BreakState::LikelyBreak, "at {at}");
            assert!(r.excluded, "the director can't cut to it (at {at})");
            assert!(
                shown(&s).contains(&w),
                "tile {w} dropped at {at}: {:?}",
                s.slots
            );
            assert_eq!(guard(&s, w), Some(SlotGuard::Break));
            assert!(score_of(&s, w) > 0.0, "not worthless while excluded");
        }
    }

    #[test]
    fn a_commercial_start_gets_the_break_grace() {
        let (mut e, s) = phone();
        let w = weakest_shown(&s);
        tight_margin(&mut e, &s, w);
        e.tick(60_000);
        e.detector.mark_picture_off(w, 61_000, None);
        for at in [62_000, 120_000, 240_000] {
            let s = e.tick(at);
            assert_eq!(row(&s, w).break_state, BreakState::Break);
            assert!(row(&s, w).excluded);
            assert!(shown(&s).contains(&w), "dropped at {at}");
            assert_eq!(guard(&s, w), Some(SlotGuard::Break), "at {at}");
        }
        // The grace runs 180 s from the break: then the tile is an ordinary one at its real score.
        let s = e.tick(61_000 + 180_000);
        assert_eq!(guard(&s, w), None);
        assert!(
            shown(&s).contains(&w),
            "the real score still beats the waiting game"
        );
    }

    #[test]
    fn a_return_from_commercial_not_confirmed_yet_keeps_its_screen() {
        let (mut e, s) = phone();
        let w = weakest_shown(&s);
        tight_margin(&mut e, &s, w);
        e.tick(60_000);
        e.detector.mark_picture_off(w, 61_000, None);
        e.tick(250_000); // past the break grace
        e.bug_sample(w, 251_000, true);
        e.bug_sample(w, 252_000, true);
        let s = e.tick(252_000);
        let g = s.games.iter().find(|g| g.id == format!("g{w}")).unwrap();
        assert!(!g.return_confirmed, "the core hasn't confirmed the return");
        assert_eq!(row(&s, w).break_state, BreakState::Live);
        assert!(row(&s, w).excluded);
        assert!(
            shown(&s).contains(&w),
            "dropped on the return: {:?}",
            s.slots
        );
        assert_eq!(guard(&s, w), Some(SlotGuard::Returning));
        // The next check agrees: an ordinary live tile, still on screen at its real score.
        e.bug_sample(w, 253_000, true);
        let s = e.tick(253_000);
        assert!(!row(&s, w).excluded);
        assert_eq!(guard(&s, w), None);
        assert!(shown(&s).contains(&w));
    }

    #[test]
    fn halftime_gets_the_break_grace_then_lets_go() {
        let (mut e, _) = phone();
        e.tick(60_000);
        let s = e.tick(61_000);
        let w = weakest_shown(&s);
        let mut board = games();
        board[usize::from(w)].status = crate::model::GameStatus::Halftime;
        board[usize::from(w)].period = 2;
        board[usize::from(w)].clock_secs = 0;
        e.ingest_scoreboard(62_000, board);
        // The detector waits for the stream to reach the half before it dims the tile.
        let mut at = 62_000;
        let s = loop {
            at += 1_000;
            let s = e.tick(at);
            assert!(shown(&s).contains(&w), "tile {w} dropped at {at}");
            if row(&s, w).break_state == BreakState::Halftime {
                break s;
            }
            assert!(at < 300_000, "no halftime");
        };
        assert_eq!(row(&s, w).break_state, BreakState::Halftime);
        assert!(row(&s, w).excluded);
        let since = s.tiles.iter().find(|t| t.index == w).unwrap().brk.since;
        assert!(shown(&s).contains(&w));
        assert_eq!(guard(&s, w), Some(SlotGuard::Break));
        let s = e.tick(since + 179_000);
        assert_eq!(guard(&s, w), Some(SlotGuard::Break));
        // After the grace a halftime tile is replaceable: any game beating it by the margin
        // takes the screen.
        e.director.cfg.hysteresis.margin = 0.0;
        let s = e.tick(since + 181_000);
        let v = s.slots.as_ref().unwrap();
        if score_of(&s, 4) > score_of(&s, w) {
            assert!(!v.order.contains(&w), "{v:?}");
        } else {
            assert_eq!(guard(&s, w), None);
        }
    }

    #[test]
    fn a_final_is_still_replaced() {
        let (mut e, s) = phone();
        let w = weakest_shown(&s);
        tight_margin(&mut e, &s, w);
        e.tick(60_000);
        let mut board = games();
        board[usize::from(w)].status = crate::model::GameStatus::Final;
        e.ingest_scoreboard(61_000, board);
        let s = e.tick(62_000);
        assert_eq!(score_of(&s, w), 0.0);
        assert!(!shown(&s).contains(&w), "a final gives way: {:?}", s.slots);
        assert!(shown(&s).contains(&4));
        let p = s.slots.as_ref().unwrap().last.clone().unwrap();
        assert_eq!(
            (p.kind, p.incoming, p.outgoing),
            (PromotionKind::Margin, 4, w)
        );
    }

    #[test]
    fn slot_commands_go_through_the_engine() {
        let (mut e, s) = phone();
        let w = weakest_shown(&s);
        let r = e.command(2_000, Command::RemoveSlot { tile: 4 });
        assert!(!r.ok);
        assert_eq!(r.message.as_deref(), Some(SlotRefusal::NotShown.message()));
        assert!(e.command(2_000, Command::RemoveSlot { tile: w }).ok);
        let s = e.tick(2_000);
        assert!(!shown(&s).contains(&w));
        assert!(shown(&s).contains(&4), "the next best fills the screen");
        assert!(e.command(3_000, Command::PinSlot { tile: 4 }).ok);
        assert_eq!(e.tick(3_000).slots.unwrap().pins, [4]);
        assert!(
            e.command(
                4_000,
                Command::SetSlots {
                    capacity: 0,
                    unplayable: vec![]
                }
            )
            .ok
        );
        assert!(e.tick(4_000).slots.is_none());
        let r = e.command(5_000, Command::PinSlot { tile: 4 });
        assert_eq!(r.message.as_deref(), Some(SlotRefusal::Off.message()));
    }

    #[test]
    fn a_stream_that_wont_play_leaves_even_when_it_is_the_program() {
        let (mut e, s) = phone();
        assert_eq!(s.featured, Some(0));
        assert_eq!(s.audio_tile, Some(0));
        assert!(shown(&s).contains(&0));
        assert!(
            e.command(
                2_000,
                Command::SetSlots {
                    capacity: 4,
                    unplayable: vec![0],
                }
            )
            .ok
        );
        let s = e.tick(2_000);
        assert!(
            !shown(&s).contains(&0),
            "the broken program leaves: {:?}",
            shown(&s)
        );
        assert_eq!(shown(&s).len(), 4, "the next game fills the screen");
        let heard = s.audio_tile.expect("something is heard");
        assert_ne!(heard, 0);
        assert!(shown(&s).contains(&heard));
        assert_eq!(
            s.tiles.iter().find(|t| t.audible).map(|t| t.index),
            Some(heard)
        );
        // The phone stops listing it once it has left. It stays off for the removal window.
        assert!(
            e.command(
                3_000,
                Command::SetSlots {
                    capacity: 4,
                    unplayable: vec![],
                }
            )
            .ok
        );
        let s = e.tick(3_000);
        assert!(!shown(&s).contains(&0));
        let s = e.tick(2_000 + 300_000 + 1);
        assert!(
            shown(&s).contains(&0),
            "after the removal window the program can return"
        );
    }

    /// Four tiles on a phone. Tile 0 is the program; `others` is how the other games stand, or None
    /// for streams without a game, such as a channel.
    fn phone_where(others: Option<GameStatus>, director: bool) -> (Engine, Millis) {
        let mut e = Engine::new(EngineMode::Live, EngineConfig::default());
        let tiles = (0..4).map(|i| {
            let mut t = tile(i);
            t.detection = DetectionMode::DataOnly;
            t.source_id = Some(format!("src-{i}"));
            if others.is_none() && i > 0 {
                (t.game_id, t.matched_by) = (None, None);
            }
            t
        });
        e.set_tiles(tiles.collect(), (0..4).map(|i| (i, source(i))).collect());
        let mut board = games();
        board.truncate(4);
        for g in board.iter_mut().skip(1) {
            g.status = others.unwrap_or(GameStatus::InProgress);
        }
        e.ingest_scoreboard(0, board);
        e.tick(0);
        let on = Command::SetSlots {
            capacity: 4,
            unplayable: vec![],
        };
        assert!(e.command(0, on).ok);
        let mut now = 0;
        while now < 120_000 {
            now += 1_000;
            e.tick(now);
        }
        assert!(e.command(now, Command::SetDirector { on: director }).ok);
        let s = e.tick(now);
        assert_eq!((s.featured, s.audio_tile), (Some(0), Some(0)));
        assert!(shown(&s).contains(&0));
        (e, now)
    }

    /// The report (ez-087): "I'm unable to remove a tile, the message is that the tile is still
    /// leaving". The phone gave the program to another tile first and waited for that to show. With
    /// nothing on air on the others the director took it back in the same tick, every time.
    #[test]
    fn the_program_can_be_removed_whatever_the_other_tiles_are_doing() {
        use GameStatus::{Delayed, Final, Halftime, InProgress, Scheduled};
        let all = [InProgress, Halftime, Delayed, Final, Scheduled].map(Some);
        for others in all.into_iter().chain([None]) {
            for director in [true, false] {
                let (mut e, now) = phone_where(others, director);
                let what = format!("{others:?}, director {director}");
                assert!(e.command(now, Command::RemoveSlot { tile: 0 }).ok);
                // Gone on the next snapshot, and for the whole removal window.
                for s in 1..300 {
                    let snap = e.tick(now + s * 1_000);
                    assert!(!shown(&snap).contains(&0), "{what}, {s} s");
                    assert_ne!(snap.featured, Some(0), "{what}, {s} s");
                    assert_ne!(snap.audio_tile, Some(0), "{what}, {s} s");
                    assert!(snap.audio_tile.is_some(), "{what}: another game is heard");
                }
            }
        }
    }

    #[test]
    fn every_tile_can_be_removed_one_after_the_other_without_a_tick_between() {
        for director in [true, false] {
            let (mut e, now) = phone_where(Some(GameStatus::InProgress), director);
            for left in (0..4).rev() {
                let program = e.director.featured().unwrap();
                assert!(e.command(now, Command::RemoveSlot { tile: program }).ok);
                assert_eq!(e.director.featured().is_some(), left > 0);
            }
            // The last one as well: nothing is on screen, and nothing is heard.
            for s in 1..60 {
                let snap = e.tick(now + s * 1_000);
                assert!(shown(&snap).is_empty(), "{s}");
                assert_eq!((snap.featured, snap.audio_tile), (None, None), "{s}");
                assert!(!snap.tiles.iter().any(|t| t.audible));
            }
            // The user opens one again. It takes back the Remove.
            let at = now + 60_000;
            assert!(e.command(at, Command::Feature { tile: 2 }).ok);
            let snap = e.tick(at);
            assert_eq!((snap.featured, shown(&snap)), (Some(2), &[2u8][..]));
        }
    }

    #[test]
    fn a_pinned_program_can_be_removed_and_loses_its_pin() {
        let (mut e, s) = phone();
        assert_eq!(s.pinned, Some(0));
        assert!(e.command(2_000, Command::PinSlot { tile: 0 }).ok);
        assert!(e.command(2_000, Command::RemoveSlot { tile: 0 }).ok);
        let s = e.tick(2_000);
        assert_eq!(s.pinned, None);
        assert!(!shown(&s).contains(&0) && s.slots.as_ref().unwrap().pins.is_empty());
        // Its row stays, for the lists with the scores. The director does not pick it.
        assert!(row(&s, 0).excluded && row(&s, 0).score > row(&s, 4).score);
    }

    #[test]
    fn the_program_can_be_swapped_for_a_game_that_is_off_the_air() {
        let (mut e, s) = phone();
        let at = shown(&s).iter().position(|t| *t == 0).unwrap();
        let mut board = games();
        board[4].status = GameStatus::Delayed;
        e.ingest_scoreboard(2_000, board);
        e.tick(2_000);
        let swap = Command::SwapSlot {
            outgoing: 0,
            incoming: 4,
        };
        assert!(e.command(3_000, swap).ok);
        for s in 3..22 {
            let snap = e.tick(s * 1_000);
            assert_eq!(shown(&snap)[at], 4, "{s}");
            assert!(!shown(&snap).contains(&0), "{s}");
            assert_ne!(snap.featured, Some(0), "{s}");
        }
    }

    /// The cleanup of old games closes a tile while the user is removing it, and the next game gets
    /// its number. What was asked for the old game is not for the new one.
    #[test]
    fn a_closed_tile_leaves_nothing_behind_for_the_next_game_on_it() {
        for ends_first in [true, false] {
            let (mut e, now) = phone_where(Some(GameStatus::InProgress), true);
            let mut tiles = e.tiles.clone();
            let sources: BTreeMap<u8, TileSource> = (1..4).map(|i| (i, source(i))).collect();
            let rest: Vec<Tile> = tiles.drain(..).filter(|t| t.index != 0).collect();
            if ends_first {
                e.set_tiles(rest.clone(), sources.clone());
                // It is not on screen any more, and there is nothing to wait for.
                e.tick(now + 1_000);
                let r = e.command(now + 1_000, Command::RemoveSlot { tile: 0 });
                assert_eq!(r.message.as_deref(), Some(SlotRefusal::NotShown.message()));
            } else {
                assert!(e.command(now, Command::RemoveSlot { tile: 0 }).ok);
                e.set_tiles(rest.clone(), sources.clone());
            }
            let s = e.tick(now + 2_000);
            assert!(!shown(&s).contains(&0) && s.featured != Some(0));
            assert!(s.audio_tile.is_some_and(|t| t != 0));
            let mut next = tile(0);
            next.game_id = Some("g4".into());
            next.source_id = Some("src-new".into());
            let mut board = games();
            board[4].id = "g4".into();
            e.ingest_scoreboard(now + 3_000, board);
            e.set_tiles(
                rest.into_iter().chain([next]).collect(),
                sources.into_iter().chain([(0, source(0))]).collect(),
            );
            let s = e.tick(now + 3_000);
            assert!(shown(&s).contains(&0), "the new game fills the free screen");
            assert!(e.command(now + 4_000, Command::RemoveSlot { tile: 0 }).ok);
            assert!(!shown(&e.tick(now + 4_000)).contains(&0));
        }
    }

    #[test]
    fn two_shown_tiles_trade_places_on_the_engine() {
        let (mut e, s) = phone();
        let before = shown(&s).to_vec();
        let (a, b) = (before[0], before[before.len() - 1]);
        assert!(e.command(2_000, Command::TradeSlots { a, b }).ok);
        let s = e.tick(2_000);
        let mut want = before.clone();
        want.swap(0, before.len() - 1);
        assert_eq!(shown(&s), want.as_slice());
        let off = (0..6u8).find(|t| !before.contains(t)).unwrap();
        let r = e.command(2_500, Command::TradeSlots { a, b: off });
        assert!(!r.ok);
        assert_eq!(r.message.as_deref(), Some(SlotRefusal::NotShown.message()));
    }

    #[test]
    fn a_cut_back_to_a_swapped_out_tile_is_shown_and_heard() {
        // Dec 9 audit E1: a Swap suppression must not hold back the director's cut.
        let (mut e, s) = phone();
        let w = weakest_shown(&s);
        assert!(
            e.command(
                2_000,
                Command::SwapSlot {
                    outgoing: w,
                    incoming: 4
                }
            )
            .ok
        );
        let s = e.tick(2_000);
        assert!(!shown(&s).contains(&w) && shown(&s).contains(&4));
        // Well inside `protect_ms`, the director cuts back to the game the user swapped out.
        assert!(e.command(3_000, Command::TogglePin { tile: w }).ok);
        let s = e.tick(3_000);
        assert_eq!(s.featured, Some(w));
        assert!(
            shown(&s).contains(&w),
            "the cut is on screen: {:?}",
            shown(&s)
        );
        assert_eq!(s.audio_tile, s.featured);
        assert_eq!(
            s.tiles.iter().find(|t| t.audible).map(|t| t.index),
            Some(w),
            "the picture on screen is the one heard"
        );
    }

    #[test]
    fn audio_moves_to_the_best_shown_tile_that_can_be_heard() {
        // Dec 9 audit E8: not blindly the first screen, which may be in a break.
        let (_, s) = phone();
        let mut snap = s.clone();
        let v = snap.slots.as_mut().unwrap();
        v.order.retain(|t| *t != 0);
        let first = v.order[0];
        for t in &mut snap.tiles {
            if t.index == first {
                t.brk.muted = true;
            }
        }
        let expected = *snap
            .slots
            .as_ref()
            .unwrap()
            .order
            .iter()
            .filter(|t| **t != first)
            .max_by(|a, b| {
                score_of(&s, **a)
                    .partial_cmp(&score_of(&s, **b))
                    .unwrap()
                    .then(b.cmp(a))
            })
            .unwrap();
        let mut audio = Some(0);
        crate::engine::hear_shown_tile(&mut snap, &mut audio, true);
        assert_eq!(snap.audio_tile, Some(expected));
        assert_eq!(audio, Some(expected), "the director follows the heard tile");
        assert_eq!(
            snap.tiles.iter().find(|t| t.audible).map(|t| t.index),
            Some(expected)
        );
        // With the director off only the snapshot moves; the user's pick is kept.
        let mut snap = s.clone();
        snap.slots.as_mut().unwrap().order.retain(|t| *t != 0);
        let mut mine = Some(0);
        crate::engine::hear_shown_tile(&mut snap, &mut mine, false);
        assert_ne!(snap.audio_tile, Some(0));
        assert_eq!(mine, Some(0));
    }

    #[test]
    fn the_users_audio_pick_comes_back_after_its_stream_plays_again() {
        let (mut e, _) = phone();
        assert!(e.command(1_500, Command::SetDirector { on: false }).ok);
        let s = e.tick(1_500);
        let w = weakest_shown(&s);
        assert!(e.command(1_600, Command::SetAudioTile { tile: w }).ok);
        let s = e.tick(1_600);
        assert_eq!(s.audio_tile, Some(w));
        let set = |unplayable: Vec<u8>| Command::SetSlots {
            capacity: 4,
            unplayable,
        };
        assert!(e.command(2_000, set(vec![w])).ok);
        let s = e.tick(2_000);
        assert!(!shown(&s).contains(&w));
        assert_ne!(s.audio_tile, Some(w), "a shown tile is heard meanwhile");
        assert!(e.command(3_000, set(vec![])).ok);
        let s = e.tick(2_000 + 300_000 + 1);
        assert!(shown(&s).contains(&w), "{:?}", shown(&s));
        assert_eq!(s.audio_tile, Some(w), "the user's pick is heard again");
    }

    #[test]
    fn unplayable_and_sourceless_tiles_are_not_candidates() {
        let (mut e, _) = phone();
        e.command(
            2_000,
            Command::SetSlots {
                capacity: 2,
                unplayable: vec![1],
            },
        );
        let s = e.tick(2_000);
        let v = s.slots.unwrap();
        assert_eq!(v.capacity, 2);
        assert!(v.candidates.iter().all(|c| c.tile != 1));
        assert!(v.order.len() <= 2 && v.order.contains(&0));
    }

    #[test]
    fn the_desktop_snapshot_has_no_slots() {
        let mut e = Engine::new(EngineMode::Replay, EngineConfig::default());
        e.set_tiles((0..2).map(tile).collect(), BTreeMap::new());
        e.ingest_scoreboard(0, games());
        let s = e.tick(0);
        assert!(s.slots.is_none());
        assert!(!serde_json::to_string(&s).unwrap().contains("\"slots\""));
    }

    #[test]
    fn the_demo_with_the_phone_layer_keeps_its_promises() {
        // Ten demo minutes at 4 and at 2 screens: never over capacity, no duplicates, the program
        // and the audio tile on screen, no tile dropped by a margin promotion inside its grace.
        for capacity in [4u8, 2] {
            let mut d =
                crate::demo::DemoDriver::new(crate::demo::DEMO_SEED, EngineConfig::default());
            d.command(
                0,
                Command::SetSlots {
                    capacity,
                    unplayable: vec![],
                },
            );
            let mut prev: Option<crate::engine::UiSnapshot> = None;
            for e in (0..600_000).step_by(2_000) {
                let s = d.snapshot_at(e);
                let v = s.slots.clone().expect("slots on");
                assert!(v.order.len() <= usize::from(capacity));
                let uniq: BTreeSet<u8> = v.order.iter().copied().collect();
                assert_eq!(uniq.len(), v.order.len());
                for t in [s.audio_tile.or(s.featured), s.featured]
                    .into_iter()
                    .flatten()
                {
                    if v.candidates.iter().any(|c| c.tile == t) {
                        assert!(
                            v.order.contains(&t),
                            "cap {capacity} at {e}: {t} hidden {v:?}"
                        );
                    }
                }
                if let (Some(p), Some(prev)) = (&v.last, &prev) {
                    let pv = prev.slots.as_ref().unwrap();
                    let fresh = pv.last.as_ref() != Some(p);
                    if p.kind == PromotionKind::Margin && fresh {
                        // The input of this very step: the tile that went was not in its grace.
                        let c = v.candidates.iter().find(|c| c.tile == p.outgoing);
                        let age = |c: &SlotCandidate| s.now.saturating_sub(c.since);
                        if let Some(c) = c {
                            assert!(
                                !(c.phase == SlotPhase::Break && age(c) < v.break_grace_ms
                                    || c.phase == SlotPhase::Returning
                                        && age(c) < v.return_grace_ms),
                                "cap {capacity} at {e}: tile {} dropped in its grace: {c:?}",
                                p.outgoing
                            );
                        }
                        assert!(!pv.pins.contains(&p.outgoing));
                    }
                }
                prev = Some(s);
            }
        }
    }

    /// A stream with commercial detection off (6ae6bf7) or a linear channel is never in a
    /// commercial on the phone or in Auto. The same missing-scorebug reads that give a normal
    /// tile its break grace and take it out of Auto's games in play leave these live: no break
    /// grace, still in play, still on screen. Halftime still applies with commercials off.
    #[test]
    fn commercials_off_or_a_linear_channel_is_never_a_commercial_on_the_phone_or_in_auto() {
        let (mut e, s) = phone();
        let others: Vec<u8> = shown(&s).iter().copied().filter(|t| *t != 0).collect();
        let [normal, off, linear] = others[..] else {
            panic!("three shown tiles beside the program: {others:?}");
        };
        assert!(
            e.command(
                1_000,
                Command::SetCommercials {
                    tile: off,
                    on: false
                }
            )
            .ok
        );
        e.tiles
            .iter_mut()
            .find(|t| t.index == linear)
            .expect("tile")
            .linear = true;
        let phase = |s: &crate::engine::UiSnapshot, t: u8| {
            s.slots
                .as_ref()
                .unwrap()
                .candidates
                .iter()
                .find(|c| c.tile == t)
                .unwrap()
                .phase
        };
        let state = |s: &crate::engine::UiSnapshot, t: u8| {
            s.tiles.iter().find(|v| v.index == t).unwrap().brk.state
        };
        let playing =
            |s: &crate::engine::UiSnapshot, t: u8| in_play(s).iter().any(|(x, _)| *x == t);

        for i in 0..12 {
            for t in [normal, off, linear] {
                e.bug_sample(t, 61_000 + i * 1_000, false);
            }
        }
        let s = e.tick(73_000);
        assert_eq!(state(&s, normal), BreakState::Break);
        assert_eq!(phase(&s, normal), SlotPhase::Break);
        assert_eq!(guard(&s, normal), Some(SlotGuard::Break));
        assert!(
            !playing(&s, normal),
            "a commercial is not one of Auto's games in play"
        );
        for t in [off, linear] {
            let v = s.tiles.iter().find(|v| v.index == t).unwrap();
            assert_eq!(v.brk.state, BreakState::Live, "tile {t}");
            assert!(!v.brk.muted, "tile {t}");
            assert!(v.breaks_off || v.linear, "tile {t} carries the flag");
            assert_eq!(row(&s, t).break_state, BreakState::Live, "tile {t}");
            assert_eq!(phase(&s, t), SlotPhase::Live, "tile {t}");
            assert_ne!(guard(&s, t), Some(SlotGuard::Break), "tile {t}");
            assert!(playing(&s, t), "tile {t} is one of Auto's games in play");
            assert!(shown(&s).contains(&t), "tile {t} kept its screen");
        }

        // Halftime still dims a tile with commercials off and gets the break grace.
        let mut board = games();
        board[usize::from(off)].status = crate::model::GameStatus::Halftime;
        board[usize::from(off)].period = 2;
        board[usize::from(off)].clock_secs = 0;
        e.ingest_scoreboard(74_000, board);
        let mut at = 74_000;
        let s = loop {
            at += 1_000;
            let s = e.tick(at);
            if state(&s, off) == BreakState::Halftime {
                break s;
            }
            assert!(at < 300_000, "no halftime");
        };
        assert_eq!(phase(&s, off), SlotPhase::Break);
        assert!(!playing(&s, off), "halftime stays off Auto's grid");
    }
}
