//! Eval regression gate (backlog item 1).
//!
//! Replays 24 synthetic Saturdays with the default engine config and compares them with
//! `fixtures/replay/baseline.json`. Fails when a mean, a worst seed, or an absolute floor is
//! worse than the gate allows, when a muted break is featured, or when a metric improves enough
//! that the committed baseline (and docs/EVAL.md) would be stale. The baseball suite has its own
//! baseline (`fixtures/replay/baseline-baseball.json`) and the same checks. See docs/EVAL.md.

use endzone_core::engine::EngineConfig;
use endzone_core::replay::eval::{self, Baseline, Suite, Verdict};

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
fn gate_fails_on_a_deliberately_bad_priority_change() {
    // Red zone / goal to go / 4th down 35-45 -> 5: the director stops prioritising scoring chances.
    let b = baseline();
    let mut cfg = EngineConfig::default();
    cfg.director.priorities.football_red_zone = 5.0;
    cfg.director.priorities.football_goal_to_go = 5.0;
    cfg.director.priorities.football_fourth_down = 5.0;
    let gate = eval::compare(&b, &eval::sweep(&b.seeds, &cfg));
    assert!(!gate.passed());
    let keys: Vec<&str> = gate.regressions().iter().map(|f| f.key.as_str()).collect();
    assert!(keys.contains(&"redZoneFeatured"), "{}", gate.summary());
}

#[test]
fn gate_fails_when_the_director_gets_twitchy() {
    // No stickiness and no margin: churn goes up, dwell goes down.
    let b = baseline();
    let mut cfg = EngineConfig::default();
    cfg.director.hysteresis.stickiness = 0.0;
    cfg.director.hysteresis.margin = 0.0;
    let gate = eval::compare(&b, &eval::sweep(&b.seeds, &cfg));
    let keys: Vec<&str> = gate.regressions().iter().map(|f| f.key.as_str()).collect();
    assert!(keys.contains(&"switchesPerHour"), "{}", gate.summary());
    assert!(gate
        .regressions()
        .iter()
        .all(|f| f.verdict != Verdict::HardRule));
}

// ---------- baseball suite (fixtures/replay/baseline-baseball.json) ----------

const BASEBALL_BASELINE: &str = include_str!("../fixtures/replay/baseline-baseball.json");

fn baseball_baseline() -> Baseline {
    serde_json::from_str(BASEBALL_BASELINE).expect("baseline-baseball.json parses")
}

fn baseball_sweep(cfg: &EngineConfig) -> eval::Sweep {
    eval::sweep_suite(Suite::Baseball, &baseball_baseline().seeds, cfg)
}

#[test]
fn baseball_baseline_covers_the_default_seed_sweep() {
    let b = baseball_baseline();
    assert_eq!(b.suite, Suite::Baseball);
    assert_eq!(b.schema_version, eval::BASELINE_SCHEMA);
    assert_eq!(b.seeds, eval::DEFAULT_SEEDS.collect::<Vec<_>>());
    assert_eq!(b.regenerate, eval::REGENERATE_BASEBALL);
    for d in eval::BASEBALL_METRICS {
        let m = b
            .metrics
            .get(d.key)
            .unwrap_or_else(|| panic!("{} missing", d.key));
        assert_eq!(m.better, d.better, "{}", d.key);
        assert_eq!(m.tolerance, d.tolerance, "{}", d.key);
        assert!(m.stats.min <= m.stats.mean && m.stats.mean <= m.stats.max);
    }
    // The football baseline is a separate file and stays football.
    assert_eq!(baseline().suite, Suite::Football);
}

#[test]
fn current_tree_passes_the_baseball_gate() {
    let b = baseball_baseline();
    let gate = eval::compare(&b, &baseball_sweep(&EngineConfig::default()));
    assert!(
        gate.passed(),
        "baseball eval gate failed:\n{}",
        gate.summary()
    );
}

#[test]
fn baseball_gate_fails_when_the_director_stops_chasing_runs() {
    // No leverage index (the leverage points and the LI-gated high-leverage trigger go away, so
    // the director stops leaning toward the spots where runs are likely) and no big-moment cuts
    // (which catch a run from the score log whatever the leverage). Since the big-moment path
    // (2026-11-23), leverage alone moves runs caught live by about 1.4 pp, inside the ±3 pp
    // tolerance, so the probe takes both away.
    let b = baseball_baseline();
    let mut cfg = EngineConfig::default();
    cfg.director.leverage.approximate_when_missing = false;
    cfg.director.big_moment.enabled = false;
    let gate = eval::compare(&b, &baseball_sweep(&cfg));
    let keys: Vec<&str> = gate.regressions().iter().map(|f| f.key.as_str()).collect();
    assert!(keys.contains(&"runsCaughtLive"), "{}", gate.summary());
}

#[test]
fn baseball_gate_fails_when_the_director_gets_twitchy() {
    let b = baseball_baseline();
    let mut cfg = EngineConfig::default();
    cfg.director.hysteresis.stickiness = 0.0;
    cfg.director.hysteresis.margin = 0.0;
    let gate = eval::compare(&b, &baseball_sweep(&cfg));
    let keys: Vec<&str> = gate.regressions().iter().map(|f| f.key.as_str()).collect();
    assert!(keys.contains(&"switchesPerHour"), "{}", gate.summary());
    assert!(gate
        .regressions()
        .iter()
        .all(|f| f.verdict != Verdict::HardRule));
}
