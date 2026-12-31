//! Demo mode: a fictional slate replayed through the real engine with canvas field graphics in
//! the UI. Fully usable with zero sources and no network. **Placeholder data only.**

use crate::detail::{GameDetail, Leader, LeaderRow, StatRow, VenueLine};
use crate::engine::{Command, CommandResult, Engine, EngineConfig, EngineMode, UiSnapshot};
use crate::matchup::{BettingLine, BoardMatchup, FormGame, Injury, TeamRecord, Weather};
use crate::media::Clip;
use crate::model::{CatalogTeam, DetectionMode, Game, Millis, PlayType, Side, Sport, Team};
use crate::news::NewsCard;
use crate::replay::{
    apply_event, engine_for, feed_stream_signals, tile_sources, Fixture, FixtureEvent,
    ReplayOptions, TileSpec,
};
use crate::sim::baseball::{BaseballGameSpec, BaseballSimConfig};
use crate::sim::{simulate, SimConfig, SimGameSpec};

const MIN: Millis = 60_000;
const HOUR: Millis = 60 * MIN;
/// Engine clock origin for fictional slates (arbitrary, keeps times positive).
pub const BASE: Millis = 12 * HOUR;

fn team(abbr: &str, name: &str, color: &str, rank: Option<u8>) -> Team {
    Team {
        id: abbr.to_lowercase(),
        abbr: abbr.into(),
        name: name.into(),
        color: color.into(),
        rank,
        short_name: String::new(),
        aliases: Vec::new(),
        logo: None,
        conference: None,
        alternate_color: None,
        color_missing: false,
        location: String::new(),
        mascot: String::new(),
    }
}

/// Fictional schools that are not on the demo slate, so Favorites can still star them.
/// Keep these in step with `PREVIEW_ROSTER` in `src/lib/favorites.ts`.
pub fn catalog() -> Vec<CatalogTeam> {
    vec![
        CatalogTeam {
            id: "rmc".into(),
            name: "Red Mesa".into(),
            abbr: "RMC".into(),
            sport: Sport::CollegeFootball,
            color: "#8d3b2f".into(),
            logo: None,
            location: String::new(),
            mascot: String::new(),
        },
        CatalogTeam {
            id: "nln".into(),
            name: "Northline".into(),
            abbr: "NLN".into(),
            sport: Sport::Hockey,
            color: "#2f5f8d".into(),
            logo: None,
            location: String::new(),
            mascot: String::new(),
        },
    ]
}

/// The fictional teams used across demo data (from the UI mockups).
pub fn teams() -> Vec<(Team, Team)> {
    vec![
        (
            team("GBU", "Granite Bluff", "#3f7fe0", None),
            team("MVU", "Marrow Valley", "#e0a43f", Some(14)),
        ),
        (
            team("CWT", "Coldwater Tech", "#36b3a8", Some(9)),
            team("IWS", "Ironwood State", "#c9473f", None),
        ),
        (
            team("SAM", "Saltmarsh A&M", "#8a6fe0", None),
            team("HPU", "Harbor Point", "#e07a3f", None),
        ),
        (
            team("PLC", "Prairie Lantern", "#d6c13c", Some(3)),
            team("TAM", "Tamarack", "#4f9a55", None),
        ),
        (
            team("ERU", "Ember Ridge", "#e05a7a", Some(6)),
            team("LKS", "Lakeshire", "#5aa0e0", None),
        ),
        (
            team("QHU", "Quarry Hill", "#9fb84a", None),
            team("JFS", "Juniper Flats", "#c06ad6", Some(21)),
        ),
        (
            team("FMU", "Fenwick Moor", "#4fc4d6", None),
            team("CGS", "Cinder Gap", "#d68a4f", None),
        ),
        (
            team("DWC", "Driftwood College", "#b0b8c8", None),
            team("KFU", "Kestrel Falls", "#7bc47f", None),
        ),
    ]
}

/// (spread_home, true_edge_home, broadcast label, tile label, delay ms, detection)
fn game_meta(i: usize) -> (f32, f32, &'static str, &'static str, u64, DetectionMode) {
    use DetectionMode::*;
    match i {
        0 => (
            -3.0,
            2.0,
            "Ch 4.1",
            "Antenna tuner · ch 4.1 · 1080i",
            6_000,
            DataAndScorebug,
        ),
        1 => (
            6.5,
            4.0,
            "EZN 1",
            "HLS stream URL · stream.example.org",
            4_500,
            DataAndScorebug,
        ),
        2 => (
            -2.5,
            1.0,
            "EZN 2",
            "Add-on channel · Example 2",
            8_000,
            DataAndScorebug,
        ),
        3 => (
            21.0,
            -18.0,
            "Provider A",
            "Provider window · remote-control mode",
            11_000,
            DataOnly,
        ),
        4 => (
            24.0,
            8.0,
            "Ch 7.1",
            "Antenna tuner · ch 7.1 · 720p",
            6_500,
            DataAndScorebug,
        ),
        5 => (
            -7.0,
            -2.0,
            "EZN 3",
            "HLS stream URL · 720p30 · local relay",
            5_000,
            DataAndScorebug,
        ),
        6 => (
            1.0,
            0.0,
            "Ch 11.1",
            "Local tuner relay · ch 11.1",
            7_000,
            DataAndScorebug,
        ),
        _ => (
            3.0,
            -1.0,
            "Provider B",
            "Provider window · remote-control mode",
            9_000,
            DataOnly,
        ),
    }
}

fn build(name: &str, seed: u64, kickoffs: &[Millis]) -> SimConfig {
    let pairs = teams();
    let mut games = vec![];
    let mut tiles = vec![];
    for (i, k) in kickoffs.iter().enumerate() {
        let (away, home) = pairs[i].clone();
        let (spread, edge, bc, label, delay, det) = game_meta(i);
        let id = format!("g{}", i + 1);
        games.push(SimGameSpec {
            id: id.clone(),
            away,
            home,
            spread_home: spread,
            true_edge_home: edge,
            kickoff_at: *k,
            broadcast: bc.into(),
        });
        tiles.push(TileSpec {
            index: i as u8,
            game_id: id,
            delay_ms: delay,
            detection: det,
            label: label.into(),
        });
    }
    SimConfig {
        name: name.into(),
        seed,
        games,
        tiles,
    }
}

/// A full synthetic Saturday window: 8 games, staggered kickoffs (replay harness fixture).
pub fn saturday_config(seed: u64) -> SimConfig {
    build(
        "Synthetic Saturday (fictional, 8 games)",
        seed,
        &[
            BASE,
            BASE,
            BASE + 10 * MIN,
            BASE + 10 * MIN,
            BASE + 50 * MIN,
            BASE + 50 * MIN,
            BASE + 100 * MIN,
            BASE + 100 * MIN,
        ],
    )
}

/// A synthetic baseball day (replay harness + baseball eval): 8 fictional games, the same tile
/// mix as the Saturday (6 data + scorebug, 2 data-only), staggered first pitches, and a
/// doubleheader (game 8 is game 2 of game 7's pair and starts 30–40 min after it ends).
pub fn baseball_config(seed: u64) -> BaseballSimConfig {
    let pairs = teams();
    // (pregame home WP, true home edge in runs per nine, first pitch)
    let meta: [(f32, f32, Millis); 8] = [
        (0.56, 0.4, BASE),
        (0.44, 0.6, BASE + 5 * MIN),
        (0.52, 0.2, BASE + 15 * MIN),
        (0.30, -1.2, BASE + 25 * MIN),
        (0.62, 0.8, BASE + 40 * MIN),
        (0.48, -0.3, BASE + 55 * MIN),
        (0.50, 0.0, BASE),
        (0.50, 0.0, BASE),
    ];
    let mut games = vec![];
    let mut tiles = vec![];
    for (i, (wp, edge, first)) in meta.into_iter().enumerate() {
        // Games 7 and 8 are the same two teams (a doubleheader).
        let (mut away, mut home) = pairs[i.min(6)].clone();
        away.rank = None;
        home.rank = None;
        let (_, _, bc, label, delay, det) = game_meta(i);
        let id = format!("b{}", i + 1);
        let (follows, dh) = match i {
            6 => (None, Some(1)),
            7 => (Some("b7".to_string()), Some(2)),
            _ => (None, None),
        };
        games.push(BaseballGameSpec {
            id: id.clone(),
            away,
            home,
            pregame_home_wp: wp,
            true_edge_home: edge,
            first_pitch_at: first,
            follows,
            doubleheader_game: dh,
            broadcast: bc.into(),
        });
        tiles.push(TileSpec {
            index: i as u8,
            game_id: id,
            delay_ms: delay,
            detection: det,
            label: label.into(),
        });
    }
    BaseballSimConfig {
        name: "Synthetic baseball day (fictional, 8 games)".into(),
        seed,
        games,
        tiles,
    }
}

/// Demo slate: 7 games at different stages when the demo starts.
pub fn demo_config(seed: u64) -> (SimConfig, Millis) {
    let start = BASE + 3 * HOUR;
    let cfg = build(
        "Demo slate (fictional, 7 games)",
        seed,
        &[
            start - 2 * HOUR - 35 * MIN, // Q4
            start - 2 * HOUR - 12 * MIN, // Q4
            start - 55 * MIN,            // Q2
            start - HOUR - 40 * MIN,     // Q3
            start - HOUR - 45 * MIN,     // Q3
            start - HOUR - 58 * MIN,     // Q3/Q4
            start - HOUR - 22 * MIN,     // around halftime
        ],
    );
    (cfg, start)
}

/// Default demo seed (picked so the opening minutes show a red-zone switch and a break).
pub const DEMO_SEED: u64 = 7;
/// Demo loops after this long.
pub const DEMO_LOOP_MS: u64 = 30 * MIN;

fn fictional_card(id: &str, headline: &str, at: Millis) -> NewsCard {
    NewsCard {
        id: id.to_string(),
        source: "placeholder".into(),
        builtin: false,
        headline: headline.to_string(),
        at,
        image: None,
        sport: None,
        teams: Vec::new(),
        teams_confident: Vec::new(),
        game_id: None,
        your_team: false,
        on_tile: None,
        also_in: 0,
    }
}

/// Fictional headlines (placeholder).
pub const NEWS: [&str; 6] = [
    "Ember Ridge's walk-on QB has three total TDs in his first start",
    "Ironwood State loses starting LT to injury; status questionable",
    "Prairie Lantern clinches bowl eligibility with rout of Tamarack",
    "Coach-speak tracker: what Harbor Point said about its kicking issues",
    "Juniper Flats' defense leads the nation in takeaways since week 6",
    "Rivalry preview: Quarry Hill and Juniper Flats meet for the 88th time",
];

/// Fictional clip titles (placeholder): (title, seconds, game index).
pub const CLIPS: [(&str, u32, usize); 6] = [
    ("ERU 61-yd catch-and-run", 38, 4),
    ("MVU strip-sack near midfield", 24, 0),
    ("PLC opening-drive TD", 51, 3),
    ("HPU one-handed grab, sideline", 19, 2),
    ("QHU 4th-down stuff at the 1", 33, 5),
    ("GBU fake punt, 22 yds", 29, 0),
];

/// The game page for a demo game: a fictional matchup, and no box score because the demo has
/// none. Every name is a placeholder and every number is made up from the team's place in
/// [`teams`]. `None` for a game that is not on the demo slate.
pub fn game_page(game: &Game, now: Millis) -> Option<GameDetail> {
    let all: Vec<Team> = teams().into_iter().flat_map(|(a, h)| [a, h]).collect();
    let place = |id: &str| all.iter().position(|t| t.id == id);
    let (away, home) = (place(&game.away.id)?, place(&game.home.id)?);
    let record = |t: usize, word: &str| {
        let lost = t % 5;
        Some(TeamRecord {
            overall: format!("{}-{lost}", 11 - lost),
            split: Some(format!("{}-{} {word}", 6 - lost.min(2), lost.min(2))),
        })
    };
    let form = |t: usize| -> Vec<FormGame> {
        (1..=5usize)
            .map(|week| {
                let won = (t + week) % 5 >= t % 5;
                let (us, them) = (24 + (t + week) % 9, 13 + (t * week) % 8);
                FormGame {
                    result: if won { "W" } else { "L" }.into(),
                    score: Some(format!("{us}-{them}")),
                    opponent: Some(format!(
                        "{} {}",
                        if week % 2 == 0 { "vs" } else { "@" },
                        all[(t + 2 * week + 1) % all.len()].abbr
                    )),
                    at: Some(now.saturating_sub(week as Millis * 7 * 24 * HOUR)),
                }
            })
            .collect()
    };
    let stat = |key, label, lower, of: &dyn Fn(usize) -> f32| {
        let cell = |t| format!("{:.1}", of(t));
        StatRow::new(key, label, cell(away), cell(home), lower)
    };
    let leader = |name: &str, pos: &str, line: String| {
        Some(Leader {
            name: name.into(),
            pos: Some(pos.into()),
            line,
        })
    };
    let injury = |name: &str, pos: &str, status: &str, part: &str| Injury {
        name: name.into(),
        pos: Some(pos.into()),
        status: status.into(),
        part: Some(part.into()),
    };
    let info = BoardMatchup {
        records: [record(away, "away"), record(home, "home")],
        line: Some(BettingLine {
            source: Some("Example Sportsbook".into()),
            spread: game.pregame.as_ref().and_then(|p| p.spread),
            total: Some(47.5),
            away_price: None,
            home_price: None,
            draw_price: None,
        }),
        weather: Some(Weather {
            sky: Some("Partly cloudy".into()),
            temp_f: Some(54),
            gust_mph: Some(12),
            precip_pct: Some(10),
        }),
        outdoors: true,
    };
    let mut board = game.clone();
    board.matchup_info = Some(Box::new(info));
    let mut page = GameDetail::from_board(&board, now)?;
    if let Some(m) = page.matchup.as_mut() {
        m.form = [form(away), form(home)];
        m.season_stats = vec![
            stat("totalPointsPerGame", "Points per game", false, &|t| {
                22.0 + (t * 7 % 16) as f32
            }),
            stat("totalPointsPerGameAllowed", "Points allowed", true, &|t| {
                16.5 + (t * 5 % 12) as f32
            }),
            stat("yardsPerGame", "Yards per game", false, &|t| {
                340.0 + (t * 23 % 110) as f32
            }),
        ];
        m.season_leaders = vec![LeaderRow {
            key: "passingYards",
            label: "Passing",
            away: leader("Alex Arm", "QB", format!("{} YDS", 2100 + away * 37)),
            home: leader("Sam Spiral", "QB", format!("{} YDS", 2100 + home * 37)),
        }];
        m.injuries = Some([
            vec![injury("Pat Placeholder", "LT", "Questionable", "Ankle")],
            vec![injury("Drew Demo", "WR", "Out", "Hamstring")],
        ]);
    }
    page.venue = Some(VenueLine {
        name: format!("{} Field", game.home.name),
        place: String::new(),
        attendance: None,
    });
    Some(page)
}

pub struct DemoDriver {
    fx: Fixture,
    start: Millis,
    loop_ms: u64,
    engine: Engine,
    cursor: usize,
    last_t: Millis,
    opts: ReplayOptions,
    cfg: EngineConfig,
    media_seq: u64,
}

impl DemoDriver {
    pub fn new(seed: u64, cfg: EngineConfig) -> Self {
        let (sim, start) = demo_config(seed);
        let fx = simulate(&sim);
        let mut d = DemoDriver {
            engine: engine_for(&fx, EngineMode::Demo, cfg.clone()),
            fx,
            start,
            loop_ms: DEMO_LOOP_MS,
            cursor: 0,
            last_t: 0,
            opts: ReplayOptions::default(),
            cfg,
            media_seq: 0,
        };
        d.rebuild();
        d
    }

    pub fn fixture(&self) -> &Fixture {
        &self.fx
    }

    pub fn engine(&self) -> &Engine {
        &self.engine
    }

    pub fn engine_mut(&mut self) -> &mut Engine {
        &mut self.engine
    }

    fn rebuild(&mut self) {
        // The phone's screens survive the loop; the layer resets its times on the new clock.
        let slots = self.engine.slot_layer().clone();
        self.engine = engine_for(&self.fx, EngineMode::Demo, self.cfg.clone());
        self.engine.set_slot_layer(slots);
        self.cursor = 0;
        self.media_seq = 0;
        let mut t = self.fx.start_ms;
        // Fast-forward silently to the demo start.
        while t < self.start {
            self.step(t, false);
            t += 1_000;
        }
        self.last_t = self.start;
        // Newest first: NEWS[0] is the most recent headline. Real feeds replace these.
        let cards = NEWS
            .iter()
            .enumerate()
            .rev()
            .map(|(i, h)| {
                fictional_card(
                    &format!("seed-news-{i}"),
                    h,
                    self.start - (i as u64 + 1) * 6 * MIN,
                )
            })
            .collect();
        self.engine.set_news(cards);
        for (i, (title, secs, gi)) in CLIPS.iter().enumerate().rev() {
            self.engine.add_clip(Clip {
                id: format!("seed-clip-{i}"),
                title: (*title).into(),
                duration_secs: *secs,
                game_id: Some(format!("g{}", gi + 1)),
                channel: "Placeholder channel".into(),
                video_id: None,
                url: None,
                image: None,
                at: self.start,
            });
        }
    }

    fn step(&mut self, t: Millis, media: bool) -> UiSnapshot {
        while self.cursor < self.fx.events.len() && self.fx.events[self.cursor].at() <= t {
            let ev = self.fx.events[self.cursor].clone();
            apply_event(&mut self.engine, &ev, t);
            if media {
                self.media_for(&ev, t);
            }
            self.cursor += 1;
        }
        feed_stream_signals(&mut self.engine, &self.fx, t, &self.opts);
        self.engine.tick(t)
    }

    fn media_for(&mut self, ev: &FixtureEvent, t: Millis) {
        let FixtureEvent::Play { game, play, .. } = ev else {
            return;
        };
        if !play.is_scoring() {
            return;
        }
        let side = play.offense.unwrap_or(Side::Away);
        let (side, what) = match play.play_type {
            PlayType::Safety => (side.other(), "safety"),
            PlayType::FieldGoalGood => (side, "field goal"),
            _ => (side, "TD"),
        };
        let us = game.score(side);
        let them = game.score(side.other());
        let name = &game.team(side).name;
        let left = crate::director::caption::time_left(game);
        let headline = match us.cmp(&them) {
            std::cmp::Ordering::Greater if us.saturating_sub(them) <= 8 => {
                format!("{name} goes ahead {us}–{them} with {left}")
            }
            std::cmp::Ordering::Greater => format!("{name} extends the lead to {us}–{them}"),
            std::cmp::Ordering::Equal => format!("{name} ties it {us}–{them} with {left}"),
            std::cmp::Ordering::Less => format!("{name} cuts it to {us}–{them}"),
        };
        self.media_seq += 1;
        self.engine.push_news(fictional_card(
            &format!("news-{}-{}", play.id, self.media_seq),
            &headline,
            t,
        ));
        let yards = play.yards_to_goal.unwrap_or(0);
        let title = match what {
            "TD" => format!("{} {yards}-yd TD", game.team(side).abbr),
            "field goal" => format!("{} {}-yd field goal", game.team(side).abbr, yards + 17),
            _ => format!("{} safety", game.team(side).abbr),
        };
        self.engine.add_clip(Clip {
            id: format!("clip-{}", play.id),
            title,
            duration_secs: 20 + (play.seq % 35),
            game_id: Some(game.id.clone()),
            channel: "Placeholder channel".into(),
            video_id: None,
            url: None,
            image: None,
            at: t,
        });
    }

    /// Snapshot at `elapsed_ms` since the demo started (loops every 30 min).
    pub fn snapshot_at(&mut self, elapsed_ms: u64) -> UiSnapshot {
        let t = self.start + elapsed_ms % self.loop_ms;
        if t < self.last_t {
            self.rebuild();
        }
        let mut cur = self.last_t;
        while cur + 1_000 < t {
            cur += 1_000;
            self.step(cur, true);
        }
        self.last_t = t;
        self.step(t, true)
    }

    /// Finals whose auto-close time (ADR-016) has passed, on the demo clock.
    pub fn finals_due(&self) -> Vec<u8> {
        self.engine.finals_due(self.last_t)
    }

    /// Take down `due` tiles the way Live mode closes a final: the tile leaves the grid. It comes
    /// back when the demo loops. The shell calls this, not `snapshot_at`, so the exported
    /// browser timeline is unchanged (the browser driver closes finals itself).
    pub fn close_finals(&mut self, due: &[u8]) {
        if due.is_empty() {
            return;
        }
        let tiles = self
            .engine
            .tiles
            .iter()
            .filter(|t| !due.contains(&t.index))
            .cloned()
            .collect();
        let sources = tile_sources(&self.fx)
            .into_iter()
            .filter(|(index, _)| !due.contains(index))
            .collect();
        self.engine.set_tiles(tiles, sources);
    }

    /// Engine time for an elapsed offset (for commands).
    pub fn now_for(&self, elapsed_ms: u64) -> Millis {
        self.start + elapsed_ms % self.loop_ms
    }

    pub fn command(&mut self, elapsed_ms: u64, cmd: Command) -> CommandResult {
        let now = self.now_for(elapsed_ms).max(self.last_t);
        self.engine.command(now, cmd)
    }
}

/// Snapshots every `every_ms` for `seconds` of demo time (browser fallback timeline).
pub fn export_timeline(seed: u64, seconds: u64, every_ms: u64) -> Vec<UiSnapshot> {
    let mut d = DemoDriver::new(seed, EngineConfig::default());
    // Frames carry the phone's screens (4, every demo stream plays) for the phone preview; the
    // desktop UI ignores them.
    d.command(
        0,
        Command::SetSlots {
            capacity: crate::director::SlotConfig::MAX_SCREENS,
            unplayable: vec![],
        },
    );
    let mut out = vec![];
    let mut e = 0;
    while e <= seconds * 1000 {
        out.push(d.snapshot_at(e));
        e += every_ms.max(250);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::GameStatus;

    #[test]
    fn catalog_teams_are_not_on_the_slate() {
        let playing: Vec<String> = teams()
            .into_iter()
            .flat_map(|(a, b)| [a.id, b.id])
            .collect();
        for team in catalog() {
            assert!(
                !playing.iter().any(|id| id == &team.id),
                "{} is on the slate",
                team.name
            );
        }
    }

    /// The snapshot's Auto shape is the rail's: 1 + n while one game leads the runner-up by more
    /// than the switch margin, the equal grid once the top games are within it. The demo has
    /// both (a 27-point lead early, 9.9 points later). A wider margin makes it all grid. Focus is
    /// off here, because it comes on top of this rule.
    #[test]
    fn auto_style_follows_the_rail_and_the_switch_margin() {
        use crate::director::auto_layout::{in_play, style_for};
        use crate::director::AutoStyle;
        let mut cfg = EngineConfig::default();
        cfg.director.auto_layout.settle_ms = 0;
        cfg.director.auto_layout.focus.enabled = false;
        let mut d = DemoDriver::new(DEMO_SEED, cfg.clone());
        let mut seen = std::collections::BTreeSet::new();
        for k in 0..=60u64 {
            let s = d.snapshot_at(k * 2_000);
            let scores: Vec<f32> = in_play(&s).iter().filter_map(|(_, sc)| *sc).collect();
            assert_eq!(
                s.auto_style,
                style_for(&scores, cfg.director.hysteresis.margin),
                "frame {k}: {scores:?}"
            );
            seen.insert(format!("{:?}", s.auto_style));
        }
        assert!(
            seen.contains("Grid") && seen.contains("MainPlus"),
            "{seen:?}"
        );

        cfg.director.hysteresis.margin = 40.0;
        let mut wide = DemoDriver::new(DEMO_SEED, cfg);
        for k in 0..=60u64 {
            let s = wide.snapshot_at(k * 2_000);
            assert_eq!(s.auto_style, AutoStyle::Grid, "frame {k}");
        }
    }

    /// The demo's big play is on screen alone, and the usual layout is back after it (ez-080).
    #[test]
    fn the_demo_goes_to_focus_and_back() {
        use crate::director::AutoStyle;
        let mut d = DemoDriver::new(DEMO_SEED, EngineConfig::default());
        let styles: Vec<AutoStyle> = (0..=150u64)
            .map(|k| {
                let s = d.snapshot_at(k * 2_000);
                if s.auto_style == AutoStyle::Focus {
                    let tile = s.featured.expect("Focus shows the featured game");
                    assert_eq!(s.audio_tile, Some(tile), "frame {k}");
                    assert!(s.auto_on.contains(&tile) && s.auto_on.len() > 1, "{k}");
                }
                s.auto_style
            })
            .collect();
        let first = styles.iter().position(|s| *s == AutoStyle::Focus);
        let first = first.expect("the demo has a moment");
        assert!(first > 0, "the demo opens on the board");
        assert!(styles[first..].iter().any(|s| *s != AutoStyle::Focus));
    }

    /// The shell starts from an empty engine and hands its phone screens to the demo's (ez-039). A
    /// demo that has just played its games to the start must have none of its own to lose.
    #[test]
    fn a_new_demo_has_the_phone_screens_of_an_empty_engine() {
        let d = DemoDriver::new(DEMO_SEED, EngineConfig::default());
        let empty = Engine::new(EngineMode::Live, EngineConfig::default());
        assert_eq!(d.engine().slot_layer(), empty.slot_layer());
    }

    #[test]
    fn demo_starts_with_games_at_varied_stages() {
        let mut d = DemoDriver::new(DEMO_SEED, EngineConfig::default());
        let s = d.snapshot_at(0);
        assert_eq!(s.tiles.len(), 7);
        assert_eq!(s.games.len(), 7);
        let live = s.games.iter().filter(|g| g.status.is_live()).count();
        assert!(
            live >= 5,
            "{live} live: {:?}",
            s.games
                .iter()
                .map(|g| (&g.id, g.status, g.period))
                .collect::<Vec<_>>()
        );
        assert!(s.featured.is_some());
        // The card follows the board the stream is showing. Demo has no delay, so it is on.
        assert_eq!(
            s.caption.as_ref().map(|c| c.kicker.as_str()),
            Some("Why we're here")
        );
        assert_eq!(s.scores.len(), d.engine.tiles.len());
        assert_eq!(s.news.len(), 6);
        assert_eq!(s.clips.len(), 6);
        assert!(s
            .games
            .iter()
            .any(|g| g.period >= 4 || g.status == GameStatus::Final));
    }

    #[test]
    fn demo_animates_over_time_and_loops() {
        let mut d = DemoDriver::new(DEMO_SEED, EngineConfig::default());
        let a = d.snapshot_at(0);
        let b = d.snapshot_at(5 * 60_000);
        assert_ne!(a.games, b.games, "scores/clocks move");
        // Some tile goes to break within the first 5 minutes.
        let mut saw_break = false;
        let mut d2 = DemoDriver::new(DEMO_SEED, EngineConfig::default());
        for s in (0..300).step_by(5) {
            let snap = d2.snapshot_at(s * 1000);
            saw_break |= snap.tiles.iter().any(|t| t.brk.muted);
        }
        assert!(saw_break);
        // Loop resets the clock.
        let l = d.snapshot_at(DEMO_LOOP_MS + 1_000);
        assert_eq!(l.now, d.now_for(1_000));
    }

    /// The shell closes a demo final when its countdown ends, as in Live mode, so the demo
    /// never sits on "0:00". The loop brings the tile back.
    #[test]
    fn a_demo_final_closes_when_its_countdown_ends() {
        let mut d = DemoDriver::new(DEMO_SEED, EngineConfig::default());
        let mut counting = None;
        let mut e = 0;
        while e < DEMO_LOOP_MS - 6 * MIN {
            let snap = d.snapshot_at(e);
            if let Some(t) = snap.tiles.iter().find(|t| t.closes_at.is_some()) {
                counting = Some((t.index, t.closes_at.unwrap()));
                break;
            }
            e += 5_000;
        }
        let (index, closes_at) = counting.expect("a demo game goes final inside the loop");
        let before = closes_at - d.now_for(e);
        d.snapshot_at(e + before - 1_000);
        assert!(d.finals_due().is_empty(), "not yet");
        d.snapshot_at(e + before);
        let due = d.finals_due();
        assert_eq!(due, vec![index]);
        d.close_finals(&due);
        let snap = d.snapshot_at(e + before + 1_000);
        assert!(snap.tiles.iter().all(|t| t.index != index));
        assert!(d.finals_due().is_empty());
        let looped = d.snapshot_at(DEMO_LOOP_MS);
        assert!(looped.tiles.iter().any(|t| t.index == index));
    }

    #[test]
    fn timeline_export_is_deterministic() {
        let a = export_timeline(DEMO_SEED, 20, 5_000);
        assert_eq!(a.len(), 5);
        assert_eq!(a, export_timeline(DEMO_SEED, 20, 5_000));
    }

    #[test]
    fn a_demo_game_has_a_fictional_matchup() {
        let d = DemoDriver::new(DEMO_SEED, EngineConfig::default());
        for g in d.engine().slate.games() {
            let page = game_page(g, BASE + 400 * 24 * HOUR).expect("a page");
            let m = page.matchup.unwrap();
            assert!(m.records.iter().all(Option::is_some));
            assert!(m.form.iter().all(|f| f.len() == 5));
            assert_eq!(m.line.unwrap().spread, g.pregame.as_ref().unwrap().spread);
            assert!(
                page.team_stats.is_empty(),
                "the demo has no box score to show"
            );
        }
        let mut stranger = d.engine().slate.games().next().unwrap().clone();
        stranger.home.id = "nobody".into();
        assert!(game_page(&stranger, BASE).is_none());
    }
}
