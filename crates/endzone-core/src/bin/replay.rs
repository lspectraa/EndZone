//! `replay` — replay a slate through the EndZone director and break detector and report metrics.
//!
//! ```text
//! cargo run -p endzone-core --bin replay -- [options]
//!   --fixture PATH          replay a fixture JSON (default: built-in synthetic Saturday)
//!   --cfbd-dir DIR          replay a CFBD-shaped slate kept locally (games.json, plays/, wp/)
//!   --seed N                synthetic slate seed (default 11)
//!   --sport football|baseball  synthetic slate (default football); with --sweep, the suite
//!   --out DIR               write report.md + report.json (default: replay-out)
//!   --export-fixture PATH   write the synthetic fixture JSON and exit
//!   --games N --minutes M   with --export-fixture: keep only N games / M minutes
//!   --export-timeline PATH  write demo UI snapshots (browser fallback) and exit
//!   --seconds N             timeline length in demo seconds (default 240)
//!   --every-ms N            timeline spacing (default 2000)
//!   --sensitivity N         director sensitivity 1-7 (default 4)
//!   --min-dwell-s N         director minimum dwell (default 20)
//!   --sweep N               eval sweep over seeds 1..=N (writes sweep.md + sweep.json)
//!   --write-baseline PATH   with --sweep: write the regression-gate baseline JSON
//!   --check-baseline PATH   with --sweep: compare with a baseline, exit non-zero on a regression
//! ```

use endzone_core::{demo, replay};
use std::path::PathBuf;
use std::process::ExitCode;

struct Args {
    fixture: Option<PathBuf>,
    cfbd_dir: Option<PathBuf>,
    seed: u64,
    out: PathBuf,
    export_fixture: Option<PathBuf>,
    export_timeline: Option<PathBuf>,
    seconds: u64,
    every_ms: u64,
    sensitivity: Option<u8>,
    min_dwell_s: Option<u64>,
    games: Option<usize>,
    minutes: Option<u64>,
    sweep: Option<u64>,
    write_baseline: Option<PathBuf>,
    check_baseline: Option<PathBuf>,
    sport: replay::eval::Suite,
}

fn usage() -> &'static str {
    "usage: replay [--fixture PATH | --cfbd-dir DIR] [--seed N] [--sport football|baseball] [--out DIR]\n              [--export-fixture PATH [--games N --minutes M]] [--export-timeline PATH --seconds N --every-ms N]\n              [--sensitivity 1-7] [--min-dwell-s N]\n              [--sweep N [--write-baseline PATH | --check-baseline PATH]]"
}

fn parse() -> Result<Args, String> {
    let mut a = Args {
        fixture: None,
        cfbd_dir: None,
        seed: 11,
        out: PathBuf::from("replay-out"),
        export_fixture: None,
        export_timeline: None,
        seconds: 240,
        every_ms: 2_000,
        sensitivity: None,
        min_dwell_s: None,
        games: None,
        minutes: None,
        sweep: None,
        write_baseline: None,
        check_baseline: None,
        sport: replay::eval::Suite::Football,
    };
    let mut it = std::env::args().skip(1);
    while let Some(flag) = it.next() {
        let mut val = || it.next().ok_or_else(|| format!("{flag} needs a value"));
        match flag.as_str() {
            "--fixture" => a.fixture = Some(val()?.into()),
            "--cfbd-dir" => a.cfbd_dir = Some(val()?.into()),
            "--seed" => a.seed = val()?.parse().map_err(|_| "bad --seed")?,
            "--out" => a.out = val()?.into(),
            "--export-fixture" => a.export_fixture = Some(val()?.into()),
            "--export-timeline" => a.export_timeline = Some(val()?.into()),
            "--seconds" => a.seconds = val()?.parse().map_err(|_| "bad --seconds")?,
            "--every-ms" => a.every_ms = val()?.parse().map_err(|_| "bad --every-ms")?,
            "--sensitivity" => {
                a.sensitivity = Some(val()?.parse().map_err(|_| "bad --sensitivity")?)
            }
            "--min-dwell-s" => {
                a.min_dwell_s = Some(val()?.parse().map_err(|_| "bad --min-dwell-s")?)
            }
            "--games" => a.games = Some(val()?.parse().map_err(|_| "bad --games")?),
            "--minutes" => a.minutes = Some(val()?.parse().map_err(|_| "bad --minutes")?),
            "--sweep" => a.sweep = Some(val()?.parse().map_err(|_| "bad --sweep")?),
            "--write-baseline" => a.write_baseline = Some(val()?.into()),
            "--check-baseline" => a.check_baseline = Some(val()?.into()),
            "--sport" => {
                a.sport = replay::eval::Suite::parse(&val()?)
                    .ok_or("--sport takes football or baseball")?
            }
            "-h" | "--help" => return Err(String::new()),
            other => return Err(format!("unknown option {other}")),
        }
    }
    Ok(a)
}

fn write(path: &PathBuf, body: &str) -> Result<(), String> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    std::fs::write(path, body).map_err(|e| format!("{}: {e}", path.display()))
}

fn run() -> Result<(), String> {
    let args = parse()?;
    if let Some(p) = &args.export_timeline {
        let tl = demo::export_timeline(demo::DEMO_SEED, args.seconds, args.every_ms);
        write(p, &serde_json::to_string(&tl).map_err(|e| e.to_string())?)?;
        println!("wrote {} snapshots to {}", tl.len(), p.display());
        return Ok(());
    }
    if let Some(p) = &args.export_fixture {
        let mut fx = args.sport.fixture(args.seed);
        if args.games.is_some() || args.minutes.is_some() {
            fx = fx.trim(
                args.games.unwrap_or(fx.games.len()),
                args.minutes.unwrap_or(24 * 60),
            );
        }
        write(p, &serde_json::to_string(&fx).map_err(|e| e.to_string())?)?;
        println!(
            "wrote synthetic fixture ({} events) to {}",
            fx.events.len(),
            p.display()
        );
        return Ok(());
    }
    let mut engine = endzone_core::engine::EngineConfig::default();
    if let Some(s) = args.sensitivity {
        engine.director.sensitivity = s.clamp(1, 7);
    }
    if let Some(d) = args.min_dwell_s {
        engine.director.min_dwell_ms = d * 1000;
    }
    if let Some(n) = args.sweep {
        return sweep(&args, n, &engine);
    }
    if args.write_baseline.is_some() || args.check_baseline.is_some() {
        return Err("--write-baseline/--check-baseline need --sweep N".into());
    }
    let fx = if let Some(dir) = &args.cfbd_dir {
        replay::cfbd::load_dir(dir, 8).map_err(|e| e.to_string())?
    } else if let Some(p) = &args.fixture {
        let body = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
        serde_json::from_str(&body).map_err(|e| format!("{}: {e}", p.display()))?
    } else {
        args.sport.fixture(args.seed)
    };
    let opts = replay::ReplayOptions {
        seed: args.seed,
        engine,
        ..Default::default()
    };
    let report = replay::run(&fx, &opts);
    let md = report.to_markdown();
    let json = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    write(&args.out.join("report.md"), &md)?;
    write(&args.out.join("report.json"), &json)?;
    println!("{md}");
    println!("wrote {}/report.md and report.json", args.out.display());
    if report.metrics.featured_in_break_s > 0 {
        return Err(format!(
            "hard rule violated: featured a muted break tile for {} s",
            report.metrics.featured_in_break_s
        ));
    }
    Ok(())
}

fn sweep(args: &Args, n: u64, engine: &endzone_core::engine::EngineConfig) -> Result<(), String> {
    use replay::eval;
    if n == 0 {
        return Err("--sweep needs at least 1 seed".into());
    }
    let seeds: Vec<u64> = (1..=n).collect();
    let sw = eval::sweep_suite(args.sport, &seeds, engine);
    let base = match &args.check_baseline {
        Some(p) => {
            let body = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
            Some(
                serde_json::from_str::<eval::Baseline>(&body)
                    .map_err(|e| format!("{}: {e}", p.display()))?,
            )
        }
        None => None,
    };
    let gate = base.as_ref().map(|b| eval::compare(b, &sw));
    let md = sw.to_markdown(base.as_ref().zip(gate.as_ref()));
    write(&args.out.join("sweep.md"), &md)?;
    write(
        &args.out.join("sweep.json"),
        &serde_json::to_string_pretty(&sw).map_err(|e| e.to_string())?,
    )?;
    println!("{md}");
    println!("wrote {}/sweep.md and sweep.json", args.out.display());
    if let Some(p) = &args.write_baseline {
        if *engine != endzone_core::engine::EngineConfig::default() {
            return Err(
                "the baseline is for the default engine config; drop --sensitivity/--min-dwell-s"
                    .into(),
            );
        }
        if !cfg!(debug_assertions) {
            return Err(
                "write the baseline from a debug build (omit --release) so the numbers match cargo test"
                    .into(),
            );
        }
        if p.is_file() {
            let body = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
            let existing: eval::Baseline = serde_json::from_str(&body)
                .map_err(|e| format!("{} is not a baseline: {e}", p.display()))?;
            let g = eval::compare(&existing, &sw);
            if !g.regressions().is_empty() {
                return Err(format!(
                    "refusing to write a baseline that regresses against the current one:\n{}",
                    g.summary()
                ));
            }
        }
        if gate.as_ref().is_some_and(|g| !g.regressions().is_empty()) {
            return Err(
                "refusing to write a baseline that regresses against the current one".into(),
            );
        }
        let b = eval::Baseline::from_sweep(&sw);
        let mut body = serde_json::to_string_pretty(&b).map_err(|e| e.to_string())?;
        body.push('\n');
        write(p, &body)?;
        println!("wrote baseline to {}", p.display());
    }
    if let Some(g) = gate {
        print!("{}", g.summary());
        if !g.regressions().is_empty() || !g.seeds_match {
            return Err("eval gate: regression against the baseline".into());
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) if e.is_empty() => {
            println!("{}", usage());
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("replay: {e}\n{}", usage());
            ExitCode::FAILURE
        }
    }
}
