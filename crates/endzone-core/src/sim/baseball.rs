//! Deterministic baseball simulator for fictional slates (replay fixtures + the baseball eval).
//!
//! Pitch by pitch and scoreboard only: every pitch is one scoreboard poll carrying the count,
//! outs, runners, pitcher, hits/errors and the board's home win probability. There is no play
//! feed, which is how a baseball path through the ESPN-style adapter looks.
//!
//! Ground-truth breaks (the detector never sees these directly):
//! - every half-inning: a commercial starting ~12 s after the third out, 2:00–2:25 long
//!   (2:45 in the middle of the 7th);
//! - a pitching change inside a half-inning: a commercial most of the time (p ≈ 0.85);
//! - a weather delay now and then (p ≈ 0.06 per game, 25–60 min; the board says "Delayed").
//!
//! On-air stoppages that look like a pause in the data but are not commercials: mound visits
//! and replay reviews. Extra innings start with a runner on second; a home team that takes the
//! lead in the bottom of the 9th or later walks off. Doubleheader game 2 starts 30–40 minutes
//! after game 1 ends.

use super::{logistic, Rng};
use crate::model::{
    BaseballState, Broadcast, Game, GameStatus, InningHalf, Millis, Pregame, Side, Situation,
    Sport, Team, WinProb,
};
use crate::replay::{Fixture, FixtureEvent, TileSpec, TruthBreak};
use std::collections::BTreeMap;

#[derive(Debug, Clone)]
pub struct BaseballGameSpec {
    pub id: String,
    pub away: Team,
    pub home: Team,
    /// Pregame home win probability.
    pub pregame_home_wp: f32,
    /// How much better the home team really is, in runs per nine innings (drives the outcome).
    pub true_edge_home: f32,
    pub first_pitch_at: Millis,
    /// Doubleheader game 2: the id of game 1. First pitch is 30–40 min after it ends, and
    /// `first_pitch_at` is ignored.
    pub follows: Option<String>,
    pub doubleheader_game: Option<u8>,
    pub broadcast: String,
}

#[derive(Debug, Clone)]
pub struct BaseballSimConfig {
    pub name: String,
    pub seed: u64,
    pub games: Vec<BaseballGameSpec>,
    pub tiles: Vec<TileSpec>,
}

/// Expected runs for the rest of a half by base state (bit 0 first, bit 1 second, bit 2 third)
/// and outs. Rounded league-typical values; the shape is what matters here.
const RUN_EXPECTANCY: [[f32; 3]; 8] = [
    [0.48, 0.25, 0.10],
    [0.85, 0.50, 0.22],
    [1.10, 0.66, 0.32],
    [1.44, 0.88, 0.43],
    [1.35, 0.95, 0.35],
    [1.75, 1.13, 0.48],
    [1.96, 1.38, 0.57],
    [2.29, 1.54, 0.75],
];

fn bases_index(b: &BaseballState) -> usize {
    usize::from(b.on_first) | usize::from(b.on_second) << 1 | usize::from(b.on_third) << 2
}

/// Expected runs still to come in the current half.
pub fn run_expectancy(b: &BaseballState) -> f32 {
    if !b.half.in_play() || b.outs >= 3 {
        return 0.0;
    }
    RUN_EXPECTANCY[bases_index(b)][usize::from(b.outs.min(2))]
}

/// Simple in-game home win-probability model: current margin, the runs the batting side is
/// expected to add this half, and the spread of the half-innings still to play.
pub fn model_wp(g: &Game, edge_home: f32) -> f32 {
    let margin = f32::from(g.home_score) - f32::from(g.away_score);
    if g.status == GameStatus::Final {
        return match margin.partial_cmp(&0.0) {
            Some(std::cmp::Ordering::Greater) => 1.0,
            Some(std::cmp::Ordering::Less) => 0.0,
            _ => 0.5,
        };
    }
    let Some(b) = g.diamond() else {
        return 0.5;
    };
    let inning = i32::from(g.period.max(1));
    let left = |n: i32| n.max(0) as f32;
    // Full halves still to come after the current one, per side.
    let (away_left, home_left) = match b.half {
        InningHalf::Top => (left(9 - inning), left(10 - inning)),
        InningHalf::Middle => (left(9 - inning), left(10 - inning)),
        InningHalf::Bottom | InningHalf::End => (left(9 - inning), left(9 - inning)),
    };
    // The home side doesn't bat in the bottom of the 9th (or later) with the lead.
    if inning >= 9 && margin > 0.0 && matches!(b.half, InningHalf::Middle | InningHalf::End) {
        return 1.0;
    }
    let re = run_expectancy(b);
    let partial = match b.half {
        InningHalf::Top => -re,
        InningHalf::Bottom => re,
        _ => 0.0,
    };
    let halves = away_left + home_left;
    let x = margin + partial + 0.5 * (home_left - away_left) + edge_home / 18.0 * halves;
    let var = 0.9 * halves + 0.6 * re + 0.3;
    let wp = logistic(1.7 * x / var.sqrt());
    (wp * 1000.0).round() / 1000.0
}

#[derive(Debug, Clone)]
struct Pitcher {
    id: String,
    pitches: u32,
    runs: u32,
    limit: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Pa {
    Continue,
    WalkOff,
}

struct GameSim<'a> {
    spec: &'a BaseballGameSpec,
    rng: Rng,
    g: Game,
    w: Millis,
    events: Vec<FixtureEvent>,
    truth: Vec<TruthBreak>,
    /// [home, away] pitcher on the mound for that team.
    pitchers: [Pitcher; 2],
    relievers_used: [u8; 2],
    third_out_at: Millis,
    /// Weather delay before this (inning, half) starts, and its length.
    delay: Option<(u8, InningHalf, Millis)>,
}

fn idx(s: Side) -> usize {
    match s {
        Side::Home => 0,
        Side::Away => 1,
    }
}

impl<'a> GameSim<'a> {
    fn b(&mut self) -> &mut BaseballState {
        self.g.baseball.get_or_insert_with(BaseballState::default)
    }

    fn st(&self) -> BaseballState {
        self.g.baseball.clone().unwrap_or_default()
    }

    fn batting(&self) -> Side {
        match self.st().half {
            InningHalf::Top | InningHalf::Middle => Side::Away,
            InningHalf::Bottom | InningHalf::End => Side::Home,
        }
    }

    fn abbr(&self, s: Side) -> String {
        self.g.team(s).abbr.clone()
    }

    fn pause(&mut self, a: f32, b: f32) {
        self.w += self.rng.range(a, b).max(0.0) as Millis;
    }

    /// Batting edge in runs per nine for `side`.
    fn edge_for(&self, side: Side) -> f32 {
        if side == Side::Home {
            self.spec.true_edge_home
        } else {
            -self.spec.true_edge_home
        }
    }

    fn board(&mut self) {
        let wp = model_wp(&self.g, self.spec.true_edge_home);
        self.g.win_prob = Some(WinProb::new(wp));
        let fielding = self.batting().other();
        let pid = self.pitchers[idx(fielding)].id.clone();
        if self.g.status == GameStatus::InProgress {
            self.b().pitcher = Some(pid);
        }
        self.events.push(FixtureEvent::Scoreboard {
            at: self.w,
            games: vec![self.g.clone()],
        });
    }

    fn text(&mut self, t: String) {
        self.g.last_play_text = Some(t);
    }

    fn new_pitcher(&mut self, team: Side) {
        let i = idx(team);
        self.relievers_used[i] += 1;
        let tag = if team == Side::Home { 'h' } else { 'a' };
        self.pitchers[i] = Pitcher {
            id: format!("{}-{tag}p{}", self.spec.id, self.relievers_used[i] + 1),
            pitches: 0,
            runs: 0,
            limit: self.rng.range(15.0, 38.0) as u32,
        };
    }

    fn tired(&self, team: Side) -> bool {
        let p = &self.pitchers[idx(team)];
        p.pitches >= p.limit || p.runs >= 5
    }

    /// Start a batting half: clear the bases and count, extra-innings runner, and a fresh
    /// pitcher between innings when the old one is spent (no cue: the half changed).
    fn start_half(&mut self, half: InningHalf) {
        let inning = self.g.period;
        let ghost = inning >= 10;
        {
            let b = self.b();
            b.half = half;
            b.outs = 0;
            b.balls = 0;
            b.strikes = 0;
            b.on_first = false;
            b.on_second = ghost;
            b.on_third = false;
        }
        let bat = self.batting();
        self.g.situation = Situation {
            possession: Some(bat),
            ..Default::default()
        };
        let fielding = bat.other();
        let p = &self.pitchers[idx(fielding)];
        if p.pitches * 100 >= p.limit * 85 || p.runs >= 4 {
            self.new_pitcher(fielding);
        }
        let label = if half == InningHalf::Top {
            "Top"
        } else {
            "Bot"
        };
        self.text(format!(
            "{label} {}",
            crate::director::caption::ordinal(inning)
        ));
        self.board();
    }

    /// The third out is on the board; the half-inning commercial, an optional weather delay,
    /// then the next half.
    fn between_halves(&mut self, next: InningHalf) {
        let inning = self.g.period;
        let gap = if next == InningHalf::Middle {
            InningHalf::Middle
        } else {
            InningHalf::End
        };
        self.pause(6_000.0, 10_000.0);
        {
            let b = self.b();
            b.half = gap;
            b.outs = 0;
            b.balls = 0;
            b.strikes = 0;
            b.on_first = false;
            b.on_second = false;
            b.on_third = false;
        }
        self.g.situation = Situation::default();
        let words = if gap == InningHalf::Middle {
            "Mid"
        } else {
            "End"
        };
        self.text(format!(
            "{words} {}",
            crate::director::caption::ordinal(inning)
        ));
        self.board();
        let start = self.third_out_at + self.rng.range(10_000.0, 14_000.0) as Millis;
        let len = if inning == 7 && gap == InningHalf::Middle {
            self.rng.range(160_000.0, 170_000.0)
        } else {
            self.rng.range(120_000.0, 145_000.0)
        };
        let end = start + len as Millis;
        self.truth.push(TruthBreak {
            game_id: self.spec.id.clone(),
            start,
            end,
            cause: "half-inning".into(),
        });
        self.w = self.w.max(end) + self.rng.range(8_000.0, 16_000.0) as Millis;

        let (next_inning, next_half) = if gap == InningHalf::Middle {
            (inning, InningHalf::Bottom)
        } else {
            (inning + 1, InningHalf::Top)
        };
        if let Some((di, dh, len)) = self.delay {
            if di == next_inning && dh == next_half {
                self.delay = None;
                self.g.status = GameStatus::Delayed;
                self.text("Rain delay".into());
                self.board();
                let start = self.w + 2_000;
                let end = start + len;
                self.truth.push(TruthBreak {
                    game_id: self.spec.id.clone(),
                    start,
                    end,
                    cause: "weather delay".into(),
                });
                self.w = end + self.rng.range(20_000.0, 40_000.0) as Millis;
                self.g.status = GameStatus::InProgress;
            }
        }
        self.g.period = next_inning;
        self.start_half(next_half);
    }

    fn score(&mut self, side: Side, runs: u16) {
        if runs == 0 {
            return;
        }
        match side {
            Side::Home => self.g.home_score += runs,
            Side::Away => self.g.away_score += runs,
        }
        self.pitchers[idx(side.other())].runs += u32::from(runs);
    }

    fn walk_off(&self) -> bool {
        self.st().half == InningHalf::Bottom
            && self.g.period >= 9
            && self.g.home_score > self.g.away_score
    }

    fn add_hit(&mut self, side: Side) {
        let b = self.b();
        match side {
            Side::Home => b.home_hits += 1,
            Side::Away => b.away_hits += 1,
        }
    }

    /// A mid-inning pitching change: the new arm's id on the board, then a commercial most
    /// of the time (on the air otherwise: the warm-up tosses).
    fn pitching_change(&mut self, fielding: Side) {
        self.pause(4_000.0, 8_000.0);
        self.new_pitcher(fielding);
        let team = self.abbr(fielding);
        self.text(format!("Pitching change, {team}"));
        self.board();
        let start = self.w + self.rng.range(6_000.0, 12_000.0) as Millis;
        let len = self.rng.range(110_000.0, 140_000.0) as Millis;
        if self.rng.chance(0.85) {
            self.truth.push(TruthBreak {
                game_id: self.spec.id.clone(),
                start,
                end: start + len,
                cause: "pitching change".into(),
            });
        }
        self.w = start + len + self.rng.range(8_000.0, 16_000.0) as Millis;
    }

    /// Advance on a ball in play. Returns runs scored.
    fn advance(&mut self, bases: u8, batter_to: u8) -> u16 {
        let mut runs = 0;
        let st = self.st();
        let mut occ = [st.on_first, st.on_second, st.on_third];
        // Runners from third down, each moving `bases` (plus a chance of an extra base on
        // singles and doubles).
        for from in (0..3).rev() {
            if !occ[from] {
                continue;
            }
            occ[from] = false;
            let extra = match (bases, from) {
                (1, 1) => u8::from(self.rng.chance(0.6)),
                (1, 0) => u8::from(self.rng.chance(0.25)),
                (2, 0) => u8::from(self.rng.chance(0.45)),
                _ => 0,
            };
            let to = from as u8 + bases + extra;
            if to >= 3 {
                runs += 1;
            } else if occ[usize::from(to)] {
                // Base taken by a runner ahead who held: stop one short.
                occ[usize::from(to) - 1] = true;
            } else {
                occ[usize::from(to)] = true;
            }
        }
        if batter_to >= 4 {
            runs += 1;
        } else if batter_to >= 1 {
            occ[usize::from(batter_to - 1)] = true;
        }
        let b = self.b();
        b.on_first = occ[0];
        b.on_second = occ[1];
        b.on_third = occ[2];
        runs
    }

    /// Forced advance on a walk. Returns runs scored.
    fn walk(&mut self) -> u16 {
        let b = self.b();
        let mut runs = 0;
        if b.on_first {
            if b.on_second {
                if b.on_third {
                    runs = 1;
                }
                b.on_third = true;
            }
            b.on_second = true;
        }
        b.on_first = true;
        runs
    }

    fn plate_appearance(&mut self) -> Pa {
        let bat = self.batting();
        let fielding = bat.other();
        let name = self.abbr(bat);
        self.pause(8_000.0, 15_000.0);

        if self.tired(fielding) {
            self.pitching_change(fielding);
        } else if self.st().runners_on() > 0 && self.rng.chance(0.035) {
            self.text("Mound visit".into());
            self.board();
            self.pause(25_000.0, 40_000.0);
        }

        let edge = self.edge_for(bat);
        loop {
            self.pause(13_000.0, 23_000.0);
            self.pitchers[idx(fielding)].pitches += 1;
            let st = self.st();
            let r = self.rng.f();
            if r < 0.37 {
                if st.balls >= 3 {
                    let runs = self.walk();
                    self.score(bat, runs);
                    let b = self.b();
                    b.balls = 0;
                    b.strikes = 0;
                    self.text(format!("{name} walk"));
                    return self.after_result();
                }
                self.b().balls += 1;
                self.board();
                continue;
            }
            if r < 0.65 || (r < 0.83 && st.strikes < 2) {
                if st.strikes >= 2 && r < 0.65 {
                    let b = self.b();
                    b.outs += 1;
                    b.balls = 0;
                    b.strikes = 0;
                    self.text(format!("{name} strikeout"));
                    return self.after_result();
                }
                self.b().strikes += 1;
                self.board();
                continue;
            }
            if r < 0.83 {
                // Two-strike foul: the count holds.
                self.board();
                continue;
            }
            // Ball in play.
            let x = self.rng.f();
            let hr = 0.034 + 0.004 * edge;
            let triple = hr + 0.005;
            let double = triple + 0.055 + 0.003 * edge;
            let single = double + 0.205 + 0.008 * edge;
            let error = single + 0.012;
            let (runs, text, hit) = if x < hr {
                let r = self.advance(3, 4);
                let what = match r {
                    1 => "solo home run".to_string(),
                    4 => "grand slam".to_string(),
                    n => format!("{n}-run home run"),
                };
                (r, format!("{name} {what}"), true)
            } else if x < triple {
                (self.advance(3, 3), format!("{name} triple"), true)
            } else if x < double {
                (self.advance(2, 2), format!("{name} double"), true)
            } else if x < single {
                (self.advance(1, 1), format!("{name} single"), true)
            } else if x < error {
                let f = self.abbr(fielding);
                let r = self.advance(1, 1);
                let b = self.b();
                match fielding {
                    Side::Home => b.home_errors += 1,
                    Side::Away => b.away_errors += 1,
                }
                (r, format!("{name} reaches on a {f} error"), false)
            } else {
                let outs = st.outs;
                if st.on_first && outs < 2 && self.rng.chance(0.15) {
                    let b = self.b();
                    b.outs += 2;
                    b.on_first = false;
                    (0, format!("{name} grounds into a double play"), false)
                } else if st.on_third && outs < 2 && self.rng.chance(0.3) {
                    let b = self.b();
                    b.outs += 1;
                    b.on_third = false;
                    (1, format!("{name} sacrifice fly"), false)
                } else {
                    let adv = st.on_second && !st.on_third && outs < 2 && self.rng.chance(0.3);
                    let b = self.b();
                    b.outs += 1;
                    if adv {
                        b.on_second = false;
                        b.on_third = true;
                    }
                    let how = ["grounds out", "flies out", "lines out", "pops out"]
                        [(x * 1000.0) as usize % 4];
                    (0, format!("{name} {how}"), false)
                }
            };
            if hit {
                self.add_hit(bat);
            }
            {
                let b = self.b();
                b.balls = 0;
                b.strikes = 0;
            }
            if self.b().outs >= 3 {
                // No run scores on the third out in this model.
                self.text(text);
                return self.after_result();
            }
            self.score(bat, runs);
            self.text(text);
            let res = self.after_result();
            if res == Pa::Continue && self.b().outs < 3 && self.rng.chance(0.025) {
                // A replay review: on the air, not a commercial.
                self.pause(8_000.0, 14_000.0);
                self.text("Play under review".into());
                self.board();
                self.pause(55_000.0, 110_000.0);
                self.text("Call on the field stands".into());
                self.board();
            }
            return res;
        }
    }

    fn after_result(&mut self) -> Pa {
        if self.walk_off() {
            let t = self.g.last_play_text.clone().unwrap_or_default();
            self.text(format!("{t}, walk-off"));
            self.board();
            return Pa::WalkOff;
        }
        if self.b().outs >= 3 {
            self.b().outs = 3;
            self.third_out_at = self.w;
        }
        self.board();
        Pa::Continue
    }

    /// Bat until three outs (or a walk-off).
    fn play_half(&mut self) -> Pa {
        let mut guard = 0;
        while self.st().outs < 3 {
            guard += 1;
            if guard > 40 {
                // Pathological seed: end the half.
                self.b().outs = 3;
                self.third_out_at = self.w;
                self.board();
                break;
            }
            if self.plate_appearance() == Pa::WalkOff {
                return Pa::WalkOff;
            }
        }
        Pa::Continue
    }

    fn finish(&mut self) {
        self.pause(10_000.0, 20_000.0);
        self.g.status = GameStatus::Final;
        self.g.situation = Situation::default();
        let b = self.b();
        b.balls = 0;
        b.strikes = 0;
        b.on_first = false;
        b.on_second = false;
        b.on_third = false;
        b.pitcher = None;
        let walk_off = self
            .g
            .last_play_text
            .as_deref()
            .is_some_and(|t| t.contains("walk-off"));
        if !walk_off {
            self.text("Final".into());
        }
        self.board();
    }

    fn run(mut self) -> (Vec<FixtureEvent>, Vec<TruthBreak>, Millis) {
        self.g.status = GameStatus::InProgress;
        self.g.period = 1;
        self.start_half(InningHalf::Top);
        let mut guard = 0;
        loop {
            guard += 1;
            self.play_half();
            if self.g.period >= 9 && self.g.home_score > self.g.away_score {
                self.finish();
                break;
            }
            self.between_halves(InningHalf::Middle);
            if self.play_half() == Pa::WalkOff {
                self.finish();
                break;
            }
            if self.g.period >= 9 && self.g.home_score != self.g.away_score || guard > 20 {
                self.finish();
                break;
            }
            self.between_halves(InningHalf::End);
        }
        let end = self.w;
        (self.events, self.truth, end)
    }
}

fn scheduled_game(spec: &BaseballGameSpec) -> Game {
    let home_wp = spec.pregame_home_wp;
    Game {
        id: spec.id.clone(),
        sport: Sport::Baseball,
        home: spec.home.clone(),
        away: spec.away.clone(),
        home_score: 0,
        away_score: 0,
        status: GameStatus::Scheduled,
        period: 0,
        clock_secs: 0,
        situation: Situation::default(),
        win_prob: Some(WinProb::new(home_wp)),
        pregame: Some(Pregame {
            game_id: spec.id.clone(),
            home_wp,
            spread: None,
            season_type: None,
        }),
        broadcasts: vec![Broadcast {
            name: spec.broadcast.clone(),
        }],
        last_play_text: None,
        starts_at: None,
        baseball: Some(BaseballState {
            doubleheader_game: spec.doubleheader_game,
            ..Default::default()
        }),
        season_type: None,
        note: None,
        soccer: None,
        team_stats: Vec::new(),
        league: None,
        tournament_id: None,
        matchup_info: None,
        fight_card: None,
    }
}

/// Simulate every game and merge into a replay fixture.
pub fn simulate(cfg: &BaseballSimConfig) -> Fixture {
    let mut events = Vec::new();
    let mut truth = Vec::new();
    let mut games = Vec::new();
    let mut ends: BTreeMap<String, Millis> = BTreeMap::new();
    for (i, spec) in cfg.games.iter().enumerate() {
        let g = scheduled_game(spec);
        games.push(g.clone());
        let mut rng = Rng::new(cfg.seed.wrapping_add(i as u64 * 7_919) ^ 0xBA5E_BA11);
        let first_pitch = match spec.follows.as_ref().and_then(|id| ends.get(id)) {
            Some(end) => end + rng.range(30.0 * 60_000.0, 40.0 * 60_000.0) as Millis,
            None => spec.first_pitch_at,
        };
        let delay = if rng.chance(0.06) {
            let inning = rng.range(3.0, 8.0) as u8;
            let half = if rng.chance(0.5) {
                InningHalf::Top
            } else {
                InningHalf::Bottom
            };
            let len = rng.range(25.0 * 60_000.0, 60.0 * 60_000.0) as Millis;
            Some((inning, half, len))
        } else {
            None
        };
        let starter = |rng: &mut Rng, tag: char| Pitcher {
            id: format!("{}-{tag}p1", spec.id),
            pitches: 0,
            runs: 0,
            limit: rng.range(85.0, 108.0) as u32,
        };
        let pitchers = [starter(&mut rng, 'h'), starter(&mut rng, 'a')];
        let sim = GameSim {
            spec,
            rng,
            g,
            w: first_pitch,
            events: vec![],
            truth: vec![],
            pitchers,
            relievers_used: [0, 0],
            third_out_at: first_pitch,
            delay,
        };
        let (ev, tr, end) = sim.run();
        ends.insert(spec.id.clone(), end);
        events.extend(ev);
        truth.extend(tr);
    }
    events.sort_by_key(FixtureEvent::at);
    truth.sort_by_key(|t| (t.start, t.game_id.clone()));
    let start_ms = cfg
        .games
        .iter()
        .filter(|g| g.follows.is_none())
        .map(|g| g.first_pitch_at)
        .min()
        .unwrap_or(0);
    let end_ms = events.last().map(FixtureEvent::at).unwrap_or(start_ms) + 60_000;
    Fixture {
        name: cfg.name.clone(),
        note: "Synthetic, fictional baseball slate generated by endzone-core::sim::baseball. \
               Placeholder data only."
            .into(),
        truth_source: "synthetic".into(),
        start_ms: start_ms.saturating_sub(60_000),
        end_ms,
        games,
        tiles: cfg.tiles.clone(),
        events,
        truth_breaks: truth,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::demo;

    fn boards(fx: &Fixture, id: &str) -> Vec<(Millis, Game)> {
        fx.events
            .iter()
            .filter_map(|e| match e {
                FixtureEvent::Scoreboard { at, games } => {
                    games.iter().find(|g| g.id == id).map(|g| (*at, g.clone()))
                }
                _ => None,
            })
            .collect()
    }

    #[test]
    fn wp_model_is_sane() {
        let mut g = crate::model::test_support::baseball_game("w");
        g.status = GameStatus::InProgress;
        g.period = 1;
        let b = g.baseball.as_mut().unwrap();
        b.half = InningHalf::Top;
        let even = model_wp(&g, 0.0);
        assert!((0.45..0.6).contains(&even), "{even}");
        // Home up 3 in the 9th is nearly over; down 3 is nearly lost.
        g.period = 9;
        g.home_score = 3;
        assert!(model_wp(&g, 0.0) > 0.9);
        g.home_score = 0;
        g.away_score = 3;
        g.baseball.as_mut().unwrap().half = InningHalf::Bottom;
        assert!(model_wp(&g, 0.0) < 0.1);
        // Bases loaded with nobody out in the bottom of the 9th, down 1: a real chance.
        g.away_score = 1;
        let b = g.baseball.as_mut().unwrap();
        b.on_first = true;
        b.on_second = true;
        b.on_third = true;
        let loaded = model_wp(&g, 0.0);
        assert!((0.4..0.85).contains(&loaded), "{loaded}");
        // Home leads after the top of the 9th: over.
        g.home_score = 2;
        g.baseball.as_mut().unwrap().half = InningHalf::Middle;
        assert_eq!(model_wp(&g, 0.0), 1.0);
    }

    #[test]
    fn simulated_games_finish_with_plausible_structure() {
        let fx = simulate(&demo::baseball_config(11));
        assert_eq!(fx.games.len(), 8);
        for g in &fx.games {
            let bs = boards(&fx, &g.id);
            let last = &bs.last().unwrap().1;
            assert_eq!(last.status, GameStatus::Final, "{}", g.id);
            assert!(last.period >= 9, "{} ended in inning {}", g.id, last.period);
            assert_ne!(last.home_score, last.away_score);
            let len_h = (bs.last().unwrap().0 - bs[0].0) as f32 / 3_600_000.0;
            assert!((2.0..4.6).contains(&len_h), "{} lasted {len_h:.2} h", g.id);
            assert!(
                bs.len() > 200 && bs.len() < 700,
                "{} boards {}",
                g.id,
                bs.len()
            );
            let halves = fx
                .truth_breaks
                .iter()
                .filter(|t| t.game_id == g.id && t.cause == "half-inning")
                .count();
            assert!(
                (15..=30).contains(&halves),
                "{} half-inning breaks {halves}",
                g.id
            );
            // The board's count and outs stay in range.
            for (_, b) in &bs {
                let d = b.diamond().unwrap();
                assert!(d.balls <= 3 && d.strikes <= 2 && d.outs <= 3);
            }
        }
        assert!(fx.events.windows(2).all(|w| w[0].at() <= w[1].at()));
        assert_eq!(fx, simulate(&demo::baseball_config(11)));
    }

    #[test]
    fn doubleheader_game_two_follows_game_one() {
        let cfg = demo::baseball_config(5);
        let fx = simulate(&cfg);
        let g2 = cfg.games.iter().find(|g| g.follows.is_some()).unwrap();
        let g1 = g2.follows.clone().unwrap();
        let end1 = boards(&fx, &g1).last().unwrap().0;
        let start2 = boards(&fx, &g2.id)[0].0;
        let gap_min = (start2 - end1) / 60_000;
        assert!((30..=40).contains(&gap_min), "{gap_min}");
        assert_eq!(
            fx.games
                .iter()
                .find(|g| g.id == g2.id)
                .unwrap()
                .diamond()
                .unwrap()
                .doubleheader_game,
            Some(2)
        );
    }

    #[test]
    fn the_sweep_sees_every_stoppage_kind() {
        let mut causes = std::collections::BTreeSet::new();
        let (mut reviews, mut visits, mut walk_offs, mut extras, mut delayed) = (0, 0, 0, 0, 0);
        for seed in 1..=12 {
            let fx = simulate(&demo::baseball_config(seed));
            causes.extend(fx.truth_breaks.iter().map(|t| t.cause.clone()));
            for e in &fx.events {
                if let FixtureEvent::Scoreboard { games, .. } = e {
                    for g in games {
                        let t = g.last_play_text.as_deref().unwrap_or("");
                        reviews += usize::from(t == "Play under review");
                        visits += usize::from(t == "Mound visit");
                        delayed += usize::from(g.status == GameStatus::Delayed);
                        if g.status == GameStatus::Final {
                            walk_offs += usize::from(t.contains("walk-off"));
                            extras += usize::from(g.period > 9);
                        }
                    }
                }
            }
        }
        for c in ["half-inning", "pitching change", "weather delay"] {
            assert!(causes.contains(c), "{c} missing from {causes:?}");
        }
        assert!(reviews > 0 && visits > 0 && walk_offs > 0 && extras > 0 && delayed > 0);
    }
}
