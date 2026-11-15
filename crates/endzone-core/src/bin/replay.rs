//! `replay` — replay a slate through the EndZone director and break detector and report metrics.
//!
//! ```text
//! cargo run -p endzone-core --bin replay -- [options]
//!   --fixture PATH          replay a fixture JSON (default: built-in synthetic Saturday)
//!   --cfbd-dir DIR          replay a CFBD-shaped slate kept locally (games.json, plays/, wp/)
//!   --seed N                synthetic slate seed (default 11)
//!   --out DIR               write report.md + report.json (default: replay-out)
//!   --export-fixture PATH   write the synthetic fixture JSON and exit
//!   --games N --minutes M   with --export-fixture: keep only N games / M minutes
//!   --export-timeline PATH  write demo UI snapshots (browser fallback) and exit
//!   --seconds N             timeline length in demo seconds (default 240)
//!   --every-ms N            timeline spacing (default 2000)
//!   --sensitivity N         director sensitivity 1-7 (default 4)
//!   --min-dwell-s N         director minimum dwell (default 20)
//! ```

use endzone_core::{demo, replay, sim};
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
}

fn usage() -> &'static str {
    "usage: replay [--fixture PATH | --cfbd-dir DIR] [--seed N] [--out DIR]\n              [--export-fixture PATH [--games N --minutes M]] [--export-timeline PATH --seconds N --every-ms N]\n              [--sensitivity 1-7] [--min-dwell-s N]"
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
        let mut fx = sim::simulate(&demo::saturday_config(args.seed));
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
    let fx = if let Some(dir) = &args.cfbd_dir {
        replay::cfbd::load_dir(dir, 8).map_err(|e| e.to_string())?
    } else if let Some(p) = &args.fixture {
        let body = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
        serde_json::from_str(&body).map_err(|e| format!("{}: {e}", p.display()))?
    } else {
        sim::simulate(&demo::saturday_config(args.seed))
    };
    let mut opts = replay::ReplayOptions {
        seed: args.seed,
        ..Default::default()
    };
    if let Some(s) = args.sensitivity {
        opts.engine.director.sensitivity = s.clamp(1, 7);
    }
    if let Some(d) = args.min_dwell_s {
        opts.engine.director.min_dwell_ms = d * 1000;
    }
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
