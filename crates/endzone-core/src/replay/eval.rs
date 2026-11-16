//! Seed-sweep eval and regression gate.
//!
//! One synthetic Saturday is a single sample; the director and the break detector can look good
//! or bad on one seed by luck. [`sweep`] replays the same slate shape across many seeds and
//! reports the mean and spread of each metric. [`compare`] checks a sweep against the committed
//! baseline (`fixtures/replay/baseline.json`) so `cargo test` fails when a mean, a worst seed,
//! or an absolute floor is worse than the gate allows — and also when a change makes a mean
//! clearly *better*, so the committed numbers (and docs/EVAL.md) never go stale. Refresh with
//! `cargo run -p endzone-core --bin replay -- --sweep 24 --write-baseline crates/endzone-core/fixtures/replay/baseline.json`.
//!
//! Everything is deterministic: the simulator, the scorebug dropouts and the engine all derive
//! from the seed, so the same tree always produces the same numbers.

use super::{run, ReplayOptions, ReplayReport};
use crate::{demo, engine::EngineConfig, sim};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Baseline file format version.
pub const BASELINE_SCHEMA: u32 = 1;

/// Seeds used for the committed baseline (24 synthetic Saturdays, 8 games each).
pub const DEFAULT_SEEDS: std::ops::RangeInclusive<u64> = 1..=24;

/// Command that regenerates the committed baseline.
pub const REGENERATE: &str = "cargo run -p endzone-core --bin replay -- --sweep 24 --write-baseline crates/endzone-core/fixtures/replay/baseline.json";

/// Which direction is good for a metric.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Better {
    Higher,
    Lower,
    /// Hard rule: must be exactly 0 on every seed.
    Zero,
}

/// One gated metric.
pub struct MetricDef {
    pub key: &'static str,
    pub label: &'static str,
    pub unit: &'static str,
    pub better: Better,
    /// Allowed drift of the sweep mean from the baseline mean before the gate fails.
    pub tolerance: f64,
    pub get: fn(&ReplayReport) -> f64,
}

fn share(a: usize, b: usize) -> f64 {
    if b == 0 {
        0.0
    } else {
        a as f64 / b as f64
    }
}

fn mode<'a>(r: &'a ReplayReport, name: &str) -> Option<&'a super::BreakMetrics> {
    r.metrics.breaks.iter().find(|b| b.mode == name)
}

fn live_s(r: &ReplayReport) -> f64 {
    f64::from(r.metrics.live_hours) * 3600.0
}

/// The gated metrics, in report order. docs/EVAL.md explains each one.
pub const METRICS: &[MetricDef] = &[
    MetricDef {
        key: "scoringCaughtLive",
        label: "Scoring plays caught live",
        unit: "share",
        better: Better::Higher,
        tolerance: 0.02,
        get: |r| share(r.metrics.scoring_caught_live, r.metrics.scoring_plays),
    },
    MetricDef {
        key: "scoringSeen",
        label: "Scoring plays seen (live or look-in ≤ 60 s)",
        unit: "share",
        better: Better::Higher,
        tolerance: 0.02,
        get: |r| {
            share(
                r.metrics.scoring_caught_live + r.metrics.scoring_caught_look_in,
                r.metrics.scoring_plays,
            )
        },
    },
    MetricDef {
        key: "redZoneFeatured",
        label: "Red-zone trips featured",
        unit: "share",
        better: Better::Higher,
        tolerance: 0.02,
        get: |r| share(r.metrics.red_zone_trips_featured, r.metrics.red_zone_trips),
    },
    MetricDef {
        key: "switchesPerHour",
        label: "Switches per live hour",
        unit: "/h",
        better: Better::Lower,
        tolerance: 1.5,
        get: |r| f64::from(r.metrics.switches_per_hour),
    },
    MetricDef {
        key: "medianDwellS",
        label: "Median dwell on a featured game",
        unit: "s",
        better: Better::Higher,
        tolerance: 3.0,
        get: |r| f64::from(r.metrics.median_dwell_s),
    },
    MetricDef {
        key: "featuredInBreakS",
        label: "Featured while muted in a break (hard rule)",
        unit: "s",
        better: Better::Zero,
        tolerance: 0.0,
        get: |r| r.metrics.featured_in_break_s as f64,
    },
    MetricDef {
        key: "featuredLikelyShare",
        label: "Share of live time featured while LIKELY_BREAK, no scorebug on screen",
        unit: "share",
        better: Better::Lower,
        tolerance: 0.01,
        get: |r| {
            let l = live_s(r);
            if l > 0.0 {
                r.metrics.featured_in_likely_s as f64 / l
            } else {
                0.0
            }
        },
    },
    MetricDef {
        key: "featuredTrueBreakShare",
        label: "Share of live time the featured stream really showed a break",
        unit: "share",
        better: Better::Lower,
        tolerance: 0.01,
        get: |r| {
            let l = live_s(r);
            if l > 0.0 {
                r.metrics.featured_in_true_break_s as f64 / l
            } else {
                0.0
            }
        },
    },
    MetricDef {
        key: "scorebugPrecision",
        label: "Break precision, data + scorebug",
        unit: "share",
        better: Better::Higher,
        tolerance: 0.01,
        get: |r| mode(r, "data + scorebug").map_or(0.0, |b| f64::from(b.precision)),
    },
    MetricDef {
        key: "scorebugRecall",
        label: "Break recall, data + scorebug",
        unit: "share",
        better: Better::Higher,
        tolerance: 0.01,
        get: |r| mode(r, "data + scorebug").map_or(0.0, |b| f64::from(b.recall)),
    },
    MetricDef {
        key: "scorebugFalseEpisodeShare",
        label: "Short false mute episodes, data + scorebug",
        unit: "share",
        better: Better::Lower,
        tolerance: 0.03,
        get: |r| {
            mode(r, "data + scorebug").map_or(0.0, |b| share(b.false_episodes, b.detected_episodes))
        },
    },
    MetricDef {
        key: "scorebugDetectLagS",
        label: "Detect lag, data + scorebug",
        unit: "s",
        better: Better::Lower,
        tolerance: 0.5,
        get: |r| mode(r, "data + scorebug").map_or(0.0, |b| f64::from(b.mean_detect_lag_s)),
    },
    MetricDef {
        key: "scorebugReturnLagS",
        label: "Return lag, data + scorebug",
        unit: "s",
        better: Better::Lower,
        tolerance: 0.5,
        get: |r| mode(r, "data + scorebug").map_or(0.0, |b| f64::from(b.mean_return_lag_s)),
    },
    MetricDef {
        key: "dataOnlyPrecision",
        label: "Break precision, data only",
        unit: "share",
        better: Better::Higher,
        tolerance: 0.02,
        get: |r| mode(r, "data only").map_or(0.0, |b| f64::from(b.precision)),
    },
    MetricDef {
        key: "dataOnlyRecall",
        label: "Break recall, data only",
        unit: "share",
        better: Better::Higher,
        tolerance: 0.02,
        get: |r| mode(r, "data only").map_or(0.0, |b| f64::from(b.recall)),
    },
    MetricDef {
        key: "dataOnlyDetectLagS",
        label: "Detect lag, data only",
        unit: "s",
        better: Better::Lower,
        tolerance: 2.0,
        get: |r| mode(r, "data only").map_or(0.0, |b| f64::from(b.mean_detect_lag_s)),
    },
    MetricDef {
        key: "dataOnlyReturnLagS",
        label: "Return lag, data only",
        unit: "s",
        better: Better::Lower,
        tolerance: 2.0,
        get: |r| mode(r, "data only").map_or(0.0, |b| f64::from(b.mean_return_lag_s)),
    },
];

/// Mean and spread of one metric across seeds.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub mean: f64,
    /// Population standard deviation across seeds.
    pub sd: f64,
    pub min: f64,
    pub max: f64,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

impl Stats {
    pub fn of(values: &[f64]) -> Stats {
        if values.is_empty() {
            return Stats {
                mean: 0.0,
                sd: 0.0,
                min: 0.0,
                max: 0.0,
            };
        }
        let n = values.len() as f64;
        let mean = values.iter().sum::<f64>() / n;
        let var = values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n;
        Stats {
            mean: round4(mean),
            sd: round4(var.sqrt()),
            min: round4(values.iter().copied().fold(f64::INFINITY, f64::min)),
            max: round4(values.iter().copied().fold(f64::NEG_INFINITY, f64::max)),
        }
    }
}

/// Metric values for one seed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedResult {
    pub seed: u64,
    pub scoring_plays: usize,
    pub red_zone_trips: usize,
    pub values: BTreeMap<String, f64>,
    /// Scoring plays not caught live, by reason (the miss log; not gated).
    #[serde(default)]
    pub miss_reasons: BTreeMap<String, usize>,
    /// Switches that left a featured game in a break (not gated).
    #[serde(default)]
    pub switches_leave_break: usize,
    /// Total director switches (not gated).
    #[serde(default)]
    pub switches: usize,
    /// Leverage cuts away from a drive in the opponent's half (not gated).
    #[serde(default)]
    pub mid_drive_cutaways: usize,
}

/// A sweep over many seeds.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sweep {
    pub seeds: Vec<u64>,
    pub per_seed: Vec<SeedResult>,
    pub stats: BTreeMap<String, Stats>,
}

/// Metric values for one report.
pub fn extract(r: &ReplayReport) -> BTreeMap<String, f64> {
    METRICS
        .iter()
        .map(|d| (d.key.to_string(), round4((d.get)(r))))
        .collect()
}

/// Replay one synthetic Saturday.
pub fn run_seed(seed: u64, engine: &EngineConfig) -> SeedResult {
    let fx = sim::simulate(&demo::saturday_config(seed));
    let opts = ReplayOptions {
        seed,
        engine: engine.clone(),
        ..Default::default()
    };
    let r = run(&fx, &opts);
    SeedResult {
        seed,
        scoring_plays: r.metrics.scoring_plays,
        red_zone_trips: r.metrics.red_zone_trips,
        values: extract(&r),
        miss_reasons: r.metrics.miss_reasons.clone(),
        switches_leave_break: r.metrics.switches_leave_break,
        switches: r.metrics.switches,
        mid_drive_cutaways: r.metrics.mid_drive_cutaways,
    }
}

/// Replay every seed (in parallel; results are in seed order and deterministic).
pub fn sweep(seeds: &[u64], engine: &EngineConfig) -> Sweep {
    let mut seeds = seeds.to_vec();
    seeds.sort_unstable();
    seeds.dedup();
    let seeds = seeds.as_slice();
    let workers = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get)
        .clamp(1, 8);
    let chunk = seeds.len().div_ceil(workers).max(1);
    let mut per_seed: Vec<SeedResult> = std::thread::scope(|s| {
        let handles: Vec<_> = seeds
            .chunks(chunk)
            .map(|c| s.spawn(move || c.iter().map(|&sd| run_seed(sd, engine)).collect::<Vec<_>>()))
            .collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().expect("replay worker panicked"))
            .collect()
    });
    per_seed.sort_by_key(|r| r.seed);
    let stats = METRICS
        .iter()
        .map(|d| {
            let vals: Vec<f64> = per_seed
                .iter()
                .map(|r| r.values.get(d.key).copied().unwrap_or(0.0))
                .collect();
            (d.key.to_string(), Stats::of(&vals))
        })
        .collect();
    Sweep {
        seeds: seeds.to_vec(),
        per_seed,
        stats,
    }
}

/// One metric in the committed baseline.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricBaseline {
    pub label: String,
    pub unit: String,
    pub better: Better,
    pub tolerance: f64,
    #[serde(flatten)]
    pub stats: Stats,
}

/// The committed baseline (`fixtures/replay/baseline.json`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Baseline {
    pub schema_version: u32,
    pub note: String,
    pub regenerate: String,
    pub slate: String,
    pub engine_config: String,
    pub seeds: Vec<u64>,
    pub metrics: BTreeMap<String, MetricBaseline>,
}

impl Baseline {
    /// Build a baseline from a sweep of the default engine config.
    pub fn from_sweep(sw: &Sweep) -> Baseline {
        let metrics = METRICS
            .iter()
            .map(|d| {
                (
                    d.key.to_string(),
                    MetricBaseline {
                        label: d.label.to_string(),
                        unit: d.unit.to_string(),
                        better: d.better,
                        tolerance: d.tolerance,
                        stats: sw.stats[d.key],
                    },
                )
            })
            .collect();
        Baseline {
            schema_version: BASELINE_SCHEMA,
            note: "Synthetic, fictional slates from endzone-core::sim. Placeholder data only. \
                   Mean and spread per metric across seeds. The gate compares means, the worst \
                   seed, and absolute floors."
                .into(),
            regenerate: REGENERATE.into(),
            slate: "demo::saturday_config(seed) — 8 fictional games, 6 data + scorebug tiles, 2 data-only tiles".into(),
            engine_config: "EngineConfig::default()".into(),
            seeds: sw.seeds.clone(),
            metrics,
        }
    }
}

/// What the gate found for one metric.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    /// Within tolerance.
    Ok,
    /// Worse than the baseline by more than the tolerance.
    Regression,
    /// Better than the baseline by more than the tolerance: refresh the baseline.
    Improved,
    /// A hard-rule metric was non-zero on at least one seed.
    HardRule,
    /// The metric is in the code but not in the baseline (or the other way round).
    Missing,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub key: String,
    pub label: String,
    pub verdict: Verdict,
    pub baseline: f64,
    pub current: f64,
    pub tolerance: f64,
}

/// Gate result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GateReport {
    pub seeds_match: bool,
    pub findings: Vec<Finding>,
}

impl GateReport {
    /// Findings that should fail the build.
    pub fn failures(&self) -> Vec<&Finding> {
        self.findings
            .iter()
            .filter(|f| f.verdict != Verdict::Ok)
            .collect()
    }

    pub fn regressions(&self) -> Vec<&Finding> {
        self.findings
            .iter()
            .filter(|f| matches!(f.verdict, Verdict::Regression | Verdict::HardRule))
            .collect()
    }

    pub fn passed(&self) -> bool {
        self.seeds_match && self.failures().is_empty()
    }

    /// Human-readable summary (used in test failure messages and by the `replay` binary).
    pub fn summary(&self) -> String {
        let mut s = String::new();
        if !self.seeds_match {
            s.push_str("seed list differs from the baseline\n");
        }
        for f in self.failures() {
            let what = match f.verdict {
                Verdict::Regression => "REGRESSION",
                Verdict::Improved => "IMPROVED (refresh the baseline)",
                Verdict::HardRule => "HARD RULE",
                Verdict::Missing => "MISSING",
                Verdict::Ok => "ok",
            };
            s.push_str(&format!(
                "{what}: {} ({}) baseline {:.4} -> now {:.4} (tolerance ±{})\n",
                f.label, f.key, f.baseline, f.current, f.tolerance
            ));
        }
        if !self.passed() {
            s.push_str(&format!("refresh after an intended change: {REGENERATE}\n"));
        }
        s
    }
}

/// Absolute floors. A sweep below one of these is a regression even if it matches
/// a baseline that was itself already too low.
fn floor_miss(key: &str, mean: f64) -> Option<bool> {
    let bad = match key {
        "scoringCaughtLive" => mean < 0.40,
        "scoringSeen" => mean < 0.45,
        "redZoneFeatured" => mean < 0.50,
        "medianDwellS" => mean < 60.0,
        "switchesPerHour" => mean > 40.0,
        "dataOnlyRecall" => mean < 0.50,
        "dataOnlyPrecision" => mean < 0.40,
        "scorebugRecall" => mean < 0.80,
        "scorebugPrecision" => mean < 0.80,
        _ => return None,
    };
    Some(bad)
}

/// Compare a sweep with the baseline.
pub fn compare(base: &Baseline, sw: &Sweep) -> GateReport {
    let mut findings = Vec::new();
    for d in METRICS {
        let current = sw.stats.get(d.key).copied();
        let Some(b) = base.metrics.get(d.key) else {
            findings.push(Finding {
                key: d.key.into(),
                label: d.label.into(),
                verdict: Verdict::Missing,
                baseline: f64::NAN,
                current: current.map_or(f64::NAN, |c| c.mean),
                tolerance: d.tolerance,
            });
            continue;
        };
        let Some(c) = current else {
            continue;
        };
        // Small epsilon so values that only differ by rounding never flip the gate.
        let tol = b.tolerance + 1e-9;
        let mut verdict = match b.better {
            Better::Zero if c.max > 0.0 => Verdict::HardRule,
            Better::Zero => Verdict::Ok,
            Better::Higher if c.mean < b.stats.mean - tol => Verdict::Regression,
            Better::Higher if c.mean > b.stats.mean + tol => Verdict::Improved,
            Better::Lower if c.mean > b.stats.mean + tol => Verdict::Regression,
            Better::Lower if c.mean < b.stats.mean - tol => Verdict::Improved,
            _ => Verdict::Ok,
        };
        // A single bad seed fails the gate even when the mean is inside tolerance.
        let worst = match b.better {
            Better::Higher => c.min < b.stats.min - tol,
            Better::Lower => c.max > b.stats.max + tol,
            Better::Zero => false,
        };
        if worst {
            verdict = Verdict::Regression;
        }
        if let Some(floor_bad) = floor_miss(d.key, c.mean) {
            if floor_bad {
                verdict = Verdict::Regression;
            }
        }
        findings.push(Finding {
            key: d.key.into(),
            label: b.label.clone(),
            verdict,
            baseline: b.stats.mean,
            current: if b.better == Better::Zero {
                c.max
            } else {
                c.mean
            },
            tolerance: b.tolerance,
        });
    }
    for k in base.metrics.keys() {
        if !METRICS.iter().any(|d| d.key == k) {
            findings.push(Finding {
                key: k.clone(),
                label: base.metrics[k].label.clone(),
                verdict: Verdict::Missing,
                baseline: base.metrics[k].stats.mean,
                current: f64::NAN,
                tolerance: base.metrics[k].tolerance,
            });
        }
    }
    GateReport {
        seeds_match: base.seeds == sw.seeds,
        findings,
    }
}

fn fmt_val(unit: &str, v: f64) -> String {
    match unit {
        "share" => format!("{:.1}%", v * 100.0),
        "s" => format!("{v:.1} s"),
        "/h" => format!("{v:.1}"),
        _ => format!("{v:.3}"),
    }
}

impl Sweep {
    /// Markdown summary: mean ± sd and range per metric, plus the gate verdict if a baseline is
    /// given.
    pub fn to_markdown(&self, gate: Option<(&Baseline, &GateReport)>) -> String {
        let mut s = String::new();
        s.push_str(&format!(
            "# Eval sweep: {} synthetic Saturdays (seeds {}–{})\n\n",
            self.seeds.len(),
            self.seeds.first().copied().unwrap_or(0),
            self.seeds.last().copied().unwrap_or(0)
        ));
        s.push_str("_Synthetic, fictional slates. Placeholder data only._\n\n");
        let plays: usize = self.per_seed.iter().map(|r| r.scoring_plays).sum();
        let trips: usize = self.per_seed.iter().map(|r| r.red_zone_trips).sum();
        s.push_str(&format!(
            "- {plays} scoring plays and {trips} red-zone trips across the sweep\n\n"
        ));
        s.push_str("| Metric | Mean ± sd | Range | Baseline | Gate |\n|---|---|---|---|---|\n");
        for d in METRICS {
            let st = self.stats[d.key];
            let (bl, verdict) = match gate {
                Some((b, g)) => (
                    b.metrics
                        .get(d.key)
                        .map_or("—".into(), |m| fmt_val(d.unit, m.stats.mean)),
                    g.findings
                        .iter()
                        .find(|f| f.key == d.key)
                        .map_or("—".into(), |f| format!("{:?}", f.verdict).to_lowercase()),
                ),
                None => ("—".into(), "—".into()),
            };
            let sd = if d.unit == "share" {
                format!("{:.1} pp", st.sd * 100.0)
            } else {
                format!("{:.1}", st.sd)
            };
            s.push_str(&format!(
                "| {} | {} ± {} | {} – {} | {} | {} |\n",
                d.label,
                fmt_val(d.unit, st.mean),
                sd,
                fmt_val(d.unit, st.min),
                fmt_val(d.unit, st.max),
                bl,
                verdict
            ));
        }
        let misses: usize = self
            .per_seed
            .iter()
            .flat_map(|r| r.miss_reasons.values())
            .sum();
        if misses > 0 {
            s.push_str(&format!(
                "\n## Miss log ({misses} scoring plays not caught live)\n\n| Reason | Count | Share of misses |\n|---|---|---|\n"
            ));
            for r in super::MissReason::ALL {
                let n: usize = self
                    .per_seed
                    .iter()
                    .filter_map(|x| x.miss_reasons.get(r.key()))
                    .sum();
                if n > 0 {
                    s.push_str(&format!(
                        "| {} | {n} | {:.0}% |\n",
                        r.label(),
                        n as f64 / misses as f64 * 100.0
                    ));
                }
            }
        }
        let switches: usize = self.per_seed.iter().map(|r| r.switches).sum();
        if switches > 0 {
            let leave: usize = self.per_seed.iter().map(|r| r.switches_leave_break).sum();
            let mid: usize = self.per_seed.iter().map(|r| r.mid_drive_cutaways).sum();
            s.push_str(&format!(
                "\n## Switches\n\n- {switches} switches: {leave} left a featured game in a break, {} were leverage cuts\n- {mid} leverage cuts left a drive in the opponent's half\n",
                switches - leave
            ));
        }
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_are_population_mean_and_sd() {
        let st = Stats::of(&[1.0, 2.0, 3.0, 4.0]);
        assert_eq!(st.mean, 2.5);
        assert_eq!(st.sd, 1.118);
        assert_eq!((st.min, st.max), (1.0, 4.0));
        assert_eq!(Stats::of(&[]).mean, 0.0);
    }

    #[test]
    fn metric_keys_are_unique() {
        let mut keys: Vec<_> = METRICS.iter().map(|d| d.key).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), METRICS.len());
    }

    fn fake(mean: f64, max: f64) -> Sweep {
        let stats = METRICS
            .iter()
            .map(|d| {
                let st = if d.better == Better::Zero {
                    Stats {
                        mean: 0.0,
                        sd: 0.0,
                        min: 0.0,
                        max,
                    }
                } else {
                    // Map the caller's level onto a value that clears the absolute floors,
                    // and keep a small delta so a 0.005 change stays inside tolerance.
                    let delta = mean - 5.0;
                    let v = if d.key == "medianDwellS" {
                        if mean >= 1.0 {
                            100.0 + delta * 10.0
                        } else {
                            10.0
                        }
                    } else if mean >= 1.0 {
                        match d.unit {
                            "share" => 0.9 + delta,
                            "s" => 2.0 + delta,
                            "/h" => 20.0 - delta,
                            _ => 100.0 + delta * 10.0,
                        }
                    } else {
                        match d.unit {
                            "share" => mean,
                            "s" => 30.0,
                            "/h" => 10.0,
                            _ => 10.0,
                        }
                    };
                    Stats {
                        mean: v,
                        sd: 0.0,
                        min: v,
                        max: v,
                    }
                };
                (d.key.to_string(), st)
            })
            .collect();
        Sweep {
            seeds: vec![1, 2],
            per_seed: vec![],
            stats,
        }
    }

    #[test]
    fn compare_flags_regressions_improvements_and_hard_rules() {
        let base = Baseline::from_sweep(&fake(5.0, 0.0));
        assert!(compare(&base, &fake(5.0, 0.0)).passed());
        // Within every metric's tolerance.
        assert!(compare(&base, &fake(5.005, 0.0)).passed());

        let worse = compare(&base, &fake(0.0, 0.0));
        let reg: Vec<_> = worse.regressions().iter().map(|f| f.key.as_str()).collect();
        assert!(reg.contains(&"scoringCaughtLive"), "{reg:?}");
        assert!(!reg.contains(&"switchesPerHour"), "lower is better there");
        assert!(worse
            .findings
            .iter()
            .any(|f| f.key == "switchesPerHour" && f.verdict == Verdict::Improved));
        assert!(!worse.passed());

        let broke = compare(&base, &fake(5.0, 3.0));
        assert_eq!(broke.regressions().len(), 1);
        assert_eq!(broke.regressions()[0].verdict, Verdict::HardRule);
        assert!(broke.summary().contains("HARD RULE"));

        let mut other_seeds = fake(5.0, 0.0);
        other_seeds.seeds = vec![9];
        assert!(!compare(&base, &other_seeds).passed());

        let mut missing = base.clone();
        missing.metrics.remove("redZoneFeatured");
        assert!(compare(&missing, &fake(5.0, 0.0))
            .failures()
            .iter()
            .any(|f| f.verdict == Verdict::Missing));
    }

    #[test]
    fn a_bad_worst_seed_or_a_floor_fails_the_gate() {
        let base = Baseline::from_sweep(&fake(5.0, 0.0));
        let mut twitchy = fake(5.0, 0.0);
        twitchy.stats.get_mut("switchesPerHour").unwrap().max = 80.0;
        assert!(compare(&base, &twitchy)
            .regressions()
            .iter()
            .any(|f| f.key == "switchesPerHour"));
        let mut quiet = fake(5.0, 0.0);
        let recall = quiet.stats.get_mut("dataOnlyRecall").unwrap();
        recall.mean = 0.2;
        recall.min = 0.2;
        recall.max = 0.2;
        assert!(compare(&base, &quiet)
            .regressions()
            .iter()
            .any(|f| f.key == "dataOnlyRecall"));
    }

    #[test]
    fn sweep_is_deterministic_and_in_seed_order() {
        let cfg = EngineConfig::default();
        let a = sweep(&[3, 1, 2], &cfg);
        let b = sweep(&[3, 1, 2], &cfg);
        assert_eq!(a, b);
        assert_eq!(
            a.per_seed.iter().map(|r| r.seed).collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
        assert_eq!(a.per_seed[0], run_seed(1, &cfg));
        assert!(a.to_markdown(None).contains("Red-zone trips featured"));
    }
}
