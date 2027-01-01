//! `replay` — replay a slate through the EndZone director and break detector and report metrics.
//!
//! ```text
//! cargo run -p endzone-core --bin replay -- [options]
//!   --fixture PATH          replay a fixture JSON (default: built-in synthetic Saturday)
//!   --seed N                synthetic slate seed (default 11)
//!   --sport football|baseball  synthetic slate (default football); with --sweep, the suite
//!   --out DIR               write report.md + report.json (default: replay-out)
//!   --export-fixture PATH   write the synthetic fixture JSON and exit
//!   --games N --minutes M   with --export-fixture: keep only N games / M minutes
//!   --export-timeline PATH  write demo UI snapshots (browser fallback) and exit
//!   --seconds N             timeline length in demo seconds (default 240)
//!   --every-ms N            timeline spacing (default 2000)
//!   --margin N              director hysteresis margin (default 12)
//!   --stickiness N          director stickiness bonus (default 10)
//!   --director-config PATH  JSON `DirectorConfig` with any featured-game tunables (SPEC §6)
//!   --poll-ms N             read the feed every N ms, results only once a play is over (default 0: at once)
//!   --extra-delay-ms N      run every stream this much further behind
//!   --sweep N               eval sweep over seeds 1..=N (writes sweep.md + sweep.json)
//!   --write-baseline PATH   with --sweep: write the regression-gate baseline JSON
//!   --check-baseline PATH   with --sweep: compare with a baseline, exit non-zero on a regression
//! ```

use endzone_core::{demo, replay};
use std::path::PathBuf;
use std::process::ExitCode;

struct Args {
    fixture: Option<PathBuf>,
    seed: u64,
    out: PathBuf,
    export_fixture: Option<PathBuf>,
    export_timeline: Option<PathBuf>,
    seconds: u64,
    every_ms: u64,
    margin: Option<f32>,
    stickiness: Option<f32>,
    director_config: Option<PathBuf>,
    games: Option<usize>,
    minutes: Option<u64>,
    poll_ms: u64,
    extra_delay_ms: u64,
    sweep: Option<u64>,
    write_baseline: Option<PathBuf>,
    check_baseline: Option<PathBuf>,
    sport: replay::eval::Suite,
}

fn usage() -> &'static str {
    "usage: replay [--fixture PATH] [--seed N] [--sport football|baseball] [--out DIR]\n              [--export-fixture PATH [--games N --minutes M]] [--export-timeline PATH --seconds N --every-ms N]\n              [--margin N] [--stickiness N] [--director-config PATH]\n              [--poll-ms N] [--extra-delay-ms N]\n              [--sweep N [--write-baseline PATH | --check-baseline PATH]]"
}

fn parse() -> Result<Args, String> {
    let mut a = Args {
        fixture: None,
        seed: 11,
        out: PathBuf::from("replay-out"),
        export_fixture: None,
        export_timeline: None,
        seconds: 240,
        every_ms: 2_000,
        margin: None,
        stickiness: None,
        director_config: None,
        games: None,
        minutes: None,
        poll_ms: 0,
        extra_delay_ms: 0,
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
            "--seed" => a.seed = val()?.parse().map_err(|_| "bad --seed")?,
            "--out" => a.out = val()?.into(),
            "--export-fixture" => a.export_fixture = Some(val()?.into()),
            "--export-timeline" => a.export_timeline = Some(val()?.into()),
            "--seconds" => a.seconds = val()?.parse().map_err(|_| "bad --seconds")?,
            "--every-ms" => a.every_ms = val()?.parse().map_err(|_| "bad --every-ms")?,
            "--margin" => a.margin = Some(val()?.parse().map_err(|_| "bad --margin")?),
            "--stickiness" => a.stickiness = Some(val()?.parse().map_err(|_| "bad --stickiness")?),
            "--director-config" => a.director_config = Some(val()?.into()),
            "--games" => a.games = Some(val()?.parse().map_err(|_| "bad --games")?),
            "--minutes" => a.minutes = Some(val()?.parse().map_err(|_| "bad --minutes")?),
            "--poll-ms" => a.poll_ms = val()?.parse().map_err(|_| "bad --poll-ms")?,
            "--extra-delay-ms" => {
                a.extra_delay_ms = val()?.parse().map_err(|_| "bad --extra-delay-ms")?
            }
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
    if let Some(p) = &args.director_config {
        let text = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
        engine.director =
            serde_json::from_str(&text).map_err(|e| format!("{}: {e}", p.display()))?;
    }
    if let Some(m) = args.margin {
        engine.director.hysteresis.margin = m.max(0.0);
    }
    if let Some(s) = args.stickiness {
        engine.director.hysteresis.stickiness = s.max(0.0);
    }
    let opts = replay::ReplayOptions {
        seed: args.seed,
        engine,
        feed_poll_ms: args.poll_ms,
        extra_delay_ms: args.extra_delay_ms,
        ..Default::default()
    };
    if let Some(n) = args.sweep {
        return sweep(&args, n, &opts);
    }
    if args.write_baseline.is_some() || args.check_baseline.is_some() {
        return Err("--write-baseline/--check-baseline need --sweep N".into());
    }
    let fx = if let Some(p) = &args.fixture {
        let body = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
        serde_json::from_str(&body).map_err(|e| format!("{}: {e}", p.display()))?
    } else {
        args.sport.fixture(args.seed)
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

fn sweep(args: &Args, n: u64, opts: &replay::ReplayOptions) -> Result<(), String> {
    use replay::eval;
    if n == 0 {
        return Err("--sweep needs at least 1 seed".into());
    }
    let seeds: Vec<u64> = (1..=n).collect();
    let sw = eval::sweep_with(args.sport, &seeds, opts);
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
        let defaults = replay::ReplayOptions {
            seed: opts.seed,
            ..Default::default()
        };
        if *opts != defaults {
            return Err(
                "the baseline is for the default engine config and feed; drop --margin/--stickiness/--director-config/--poll-ms/--extra-delay-ms"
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
