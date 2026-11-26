//! The watermark reader in the replay harness ([`ReplayOptions::simulate_watermark`]): the
//! network mark is up during the game and gone in a commercial, and half of the simulated
//! scorebug dropouts are replays with a REPLAY tag. Off by default, so the eval baselines don't
//! move; these tests compare the two.

use super::{run, ReplayOptions, ReplayReport};
use crate::demo;
use crate::sim;

fn seed_run(seed: u64, watermark: bool) -> ReplayReport {
    let fx = sim::simulate(&demo::saturday_config(seed));
    run(
        &fx,
        &ReplayOptions {
            seed,
            simulate_watermark: watermark,
            ..Default::default()
        },
    )
}

/// Replays on the featured game neither thrash the feature nor mute as commercials: with the
/// reader on, switches per hour stay within one of the run without it, no tile is featured in
/// a break, and REPLAY-tagged dropouts no longer turn into false mute episodes.
#[test]
fn simulated_replays_do_not_thrash_or_mute() {
    for seed in [3, 11] {
        let off = seed_run(seed, false);
        let on = seed_run(seed, true);
        let (a, b) = (&off.metrics, &on.metrics);
        assert!(
            b.switches_per_hour <= a.switches_per_hour + 1.0,
            "seed {seed}: {} → {} switches/h",
            a.switches_per_hour,
            b.switches_per_hour
        );
        assert_eq!(b.featured_in_break_s, 0, "seed {seed}");
        let false_eps = |r: &ReplayReport| {
            r.metrics
                .breaks
                .iter()
                .map(|m| m.false_episodes)
                .sum::<usize>()
        };
        assert!(
            false_eps(&on) <= false_eps(&off),
            "seed {seed}: {} → {} false mute episodes",
            false_eps(&off),
            false_eps(&on)
        );
        // Scoring plays still reach the screen at least as often.
        assert!(
            b.scoring_caught_live + 2 >= a.scoring_caught_live,
            "seed {seed}: {} → {}",
            a.scoring_caught_live,
            b.scoring_caught_live
        );
    }
}

/// The 24-seed comparison quoted in docs/EVAL.md ("Watermark reader in the harness"):
/// `cargo test -p endzone-core --release --lib watermark_sweep -- --ignored --nocapture`.
#[test]
#[ignore = "slow: 48 synthetic Saturdays; run by hand for docs/EVAL.md"]
fn watermark_sweep() {
    let mut rows = Vec::new();
    for on in [false, true] {
        let (mut plays, mut caught, mut switches, mut hours, mut false_eps, mut eps) =
            (0usize, 0usize, 0usize, 0f32, 0usize, 0usize);
        let mut red = (0usize, 0usize);
        for seed in 1..=24 {
            let r = seed_run(seed, on);
            let m = &r.metrics;
            plays += m.scoring_plays;
            caught += m.scoring_caught_live;
            switches += m.switches;
            hours += m.live_hours;
            red.0 += m.red_zone_trips;
            red.1 += m.red_zone_trips_featured;
            for b in &m.breaks {
                false_eps += b.false_episodes;
                eps += b.detected_episodes;
            }
        }
        rows.push(format!(
            "| {} | {:.1}% | {:.1}% | {:.1} | {} of {} |",
            if on { "on" } else { "off" },
            100.0 * caught as f32 / plays.max(1) as f32,
            100.0 * red.1 as f32 / red.0.max(1) as f32,
            switches as f32 / hours.max(0.01),
            false_eps,
            eps
        ));
    }
    println!("| Watermark reader | Scoring plays caught live | Red zone featured | Switches/h | False mute episodes |");
    println!("|---|---|---|---|---|");
    for r in rows {
        println!("{r}");
    }
}
