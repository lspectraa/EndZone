//! Eval regression gate (backlog item 1).
//!
//! Replays 24 synthetic Saturdays with the default engine config and compares the metric means
//! with `fixtures/replay/baseline.json`. Fails when a change makes a key metric worse than its
//! tolerance, breaks the "never feature a muted break" hard rule, or improves a metric enough
//! that the committed baseline (and docs/EVAL.md) would be stale. See docs/EVAL.md.

use endzone_core::engine::EngineConfig;
use endzone_core::replay::eval::{self, Baseline, Verdict};

const BASELINE: &str = include_str!("../fixtures/replay/baseline.json");

fn baseline() -> Baseline {
    serde_json::from_str(BASELINE).expect("baseline.json parses")
}

#[test]
fn baseline_covers_the_default_seed_sweep() {
    let b = baseline();
    assert_eq!(b.schema_version, eval::BASELINE_SCHEMA);
    assert_eq!(b.seeds, eval::DEFAULT_SEEDS.collect::<Vec<_>>());
    assert!(b.seeds.len() >= 20);
    for d in eval::METRICS {
        let m = b
            .metrics
            .get(d.key)
            .unwrap_or_else(|| panic!("{} missing", d.key));
        assert_eq!(m.better, d.better, "{}", d.key);
        assert_eq!(
            m.tolerance, d.tolerance,
            "{}: change tolerances in eval.rs",
            d.key
        );
        assert!(m.stats.min <= m.stats.mean && m.stats.mean <= m.stats.max);
    }
}

#[test]
fn current_tree_passes_the_gate() {
    let b = baseline();
    let sw = eval::sweep(&b.seeds, &EngineConfig::default());
    let gate = eval::compare(&b, &sw);
    assert!(gate.passed(), "eval gate failed:\n{}", gate.summary());
}

#[test]
fn gate_fails_on_a_deliberately_bad_weight_change() {
    // Red-zone weight 45 -> 5: the director stops prioritising red-zone trips.
    let b = baseline();
    let mut cfg = EngineConfig::default();
    cfg.director.weights.red_zone = 5.0;
    let gate = eval::compare(&b, &eval::sweep(&b.seeds, &cfg));
    assert!(!gate.passed());
    let keys: Vec<&str> = gate.regressions().iter().map(|f| f.key.as_str()).collect();
    assert!(keys.contains(&"redZoneFeatured"), "{}", gate.summary());
}

#[test]
fn gate_fails_when_the_director_gets_twitchy() {
    // Sensitivity 7 + 5 s dwell: churn goes up, dwell goes down.
    let b = baseline();
    let mut cfg = EngineConfig::default();
    cfg.director.sensitivity = 7;
    cfg.director.min_dwell_ms = 5_000;
    let gate = eval::compare(&b, &eval::sweep(&b.seeds, &cfg));
    let keys: Vec<&str> = gate.regressions().iter().map(|f| f.key.as_str()).collect();
    assert!(keys.contains(&"switchesPerHour"), "{}", gate.summary());
    assert!(gate
        .regressions()
        .iter()
        .all(|f| f.verdict != Verdict::HardRule));
}
