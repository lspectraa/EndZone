//! Deterministic football simulator for fictional slates (demo mode + replay fixtures).
//!
//! Produces plays with wallclock times, scoreboard states, home win probability and the
//! *ground-truth* media breaks (which the detector never sees directly). Break structure follows
//! research §6.1–6.2: pods of 2:00–3:20 after kickoffs, scores/PATs, quarter ends, some changes
//! of possession and team timeouts; a near-certain break at the Q2/Q4 2:00 mark; ~18 min
//! halftime; occasional injury stoppages that look like breaks in the data but aren't.

use crate::model::{
    Broadcast, Game, GameStatus, Millis, Play, PlayType, Pregame, Side, Situation, Sport, Team,
    WinProb,
};
use crate::replay::{Fixture, FixtureEvent, TileSpec, TruthBreak};

pub mod baseball;

/// SplitMix64 — tiny, deterministic, good enough for simulation.
#[derive(Debug, Clone)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed ^ 0x9E37_79B9_7F4A_7C15)
    }
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in [0, 1).
    pub fn f(&mut self) -> f32 {
        (self.next_u64() >> 40) as f32 / (1u64 << 24) as f32
    }
    pub fn range(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.f()
    }
    pub fn chance(&mut self, p: f32) -> bool {
        self.f() < p
    }
    /// Approximately normal (sum of uniforms).
    pub fn normal(&mut self, mean: f32, sd: f32) -> f32 {
        let s: f32 = (0..6).map(|_| self.f()).sum::<f32>() - 3.0;
        mean + sd * s / std::f32::consts::FRAC_1_SQRT_2
    }
}

/// Deterministic hash → [0,1) for per-time decisions (bug dropouts etc.).
pub fn hash01(a: u64, b: u64) -> f32 {
    let mut r = Rng::new(a.wrapping_mul(0x100_0000_01B3) ^ b);
    r.f()
}

#[derive(Debug, Clone)]
pub struct SimGameSpec {
    pub id: String,
    pub away: Team,
    pub home: Team,
    /// Home spread (positive = home is the underdog by that many points).
    pub spread_home: f32,
    /// How much better the home team actually plays (points); drives the outcome.
    pub true_edge_home: f32,
    pub kickoff_at: Millis,
    pub broadcast: String,
}

#[derive(Debug, Clone)]
pub struct SimConfig {
    pub name: String,
    pub seed: u64,
    pub games: Vec<SimGameSpec>,
    pub tiles: Vec<TileSpec>,
}

fn logistic(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// Pregame home win probability from the spread.
pub fn pregame_wp(spread_home: f32) -> f32 {
    logistic(1.6 * (-spread_home) / 15.0)
}

/// Simple in-game home win-probability model.
pub fn model_wp(g: &Game, edge_home: f32) -> f32 {
    if g.status == GameStatus::Final {
        return match g.home_score.cmp(&g.away_score) {
            std::cmp::Ordering::Greater => 1.0,
            std::cmp::Ordering::Less => 0.0,
            std::cmp::Ordering::Equal => 0.5,
        };
    }
    let t = (g.regulation_secs_left() as f32 / 3600.0).max(0.002);
    let margin = f32::from(g.home_score) - f32::from(g.away_score);
    let ep = match (g.situation.possession, g.situation.yards_to_goal) {
        (Some(side), Some(y)) => {
            let v = 3.5 - f32::from(y) / 100.0 * 4.5;
            if side == Side::Home {
                v
            } else {
                -v
            }
        }
        _ => 0.0,
    };
    let x = margin + ep + edge_home * t;
    let sd = 14.0 * t.sqrt() + 1.0;
    let wp = logistic(1.6 * x / sd);
    (wp * 1000.0).round() / 1000.0
}

struct GameSim<'a> {
    spec: &'a SimGameSpec,
    rng: Rng,
    g: Game,
    w: Millis,
    seq: u32,
    events: Vec<FixtureEvent>,
    truth: Vec<TruthBreak>,
    timeouts: [u8; 2],
}

impl<'a> GameSim<'a> {
    fn side_idx(s: Side) -> usize {
        match s {
            Side::Home => 0,
            Side::Away => 1,
        }
    }

    fn edge_for(&self, offense: Side) -> f32 {
        if offense == Side::Home {
            self.spec.true_edge_home
        } else {
            -self.spec.true_edge_home
        }
    }

    fn wp(&self) -> f32 {
        model_wp(&self.g, self.spec.true_edge_home)
    }

    fn advance(&mut self, ms: f32) {
        self.w += ms.max(0.0) as Millis;
    }

    /// Advance the wall clock by a random amount in `[a, b)` ms.
    fn pause(&mut self, a: f32, b: f32) {
        let ms = self.rng.range(a, b);
        self.advance(ms);
    }

    fn emit(&mut self, t: PlayType, text: String, offense: Option<Side>) {
        self.seq += 1;
        let s = &self.g.situation;
        let play = Play {
            id: format!("{}-{}", self.spec.id, self.seq),
            game_id: self.spec.id.clone(),
            seq: self.seq,
            period: self.g.period,
            clock_secs: self.g.clock_secs,
            play_type: t,
            offense,
            down: s.down,
            distance: s.distance,
            yards_to_goal: s.yards_to_goal,
            home_score: self.g.home_score,
            away_score: self.g.away_score,
            text,
            wallclock: Some(self.w),
            change_of_possession: false,
        };
        let wp = self.wp();
        self.g.win_prob = Some(WinProb::new(wp));
        self.events.push(FixtureEvent::Play {
            at: self.w,
            game: Box::new(self.g.clone()),
            play,
            home_wp: Some(wp),
        });
    }

    fn scoreboard(&mut self) {
        self.g.win_prob = Some(WinProb::new(self.wp()));
        self.events.push(FixtureEvent::Scoreboard {
            at: self.w,
            games: vec![self.g.clone()],
        });
    }

    /// Maybe a media timeout right now. Returns true if one happened (time advanced past it).
    fn media_break(&mut self, cause: &str, p: f32, pod_ms: f32) -> bool {
        if !self.rng.chance(p) {
            return false;
        }
        let start = self.w + 4_000;
        let len = pod_ms + self.rng.range(-8_000.0, 12_000.0);
        let end = start + len as Millis;
        self.truth.push(TruthBreak {
            game_id: self.spec.id.clone(),
            start,
            end,
            cause: cause.into(),
        });
        self.w = end + self.rng.range(10_000.0, 20_000.0) as Millis;
        true
    }

    fn set_ball(&mut self, offense: Side, ytg: u8) {
        let ytg = ytg.clamp(1, 99);
        self.g.situation = Situation {
            possession: Some(offense),
            down: Some(1),
            distance: Some(10.min(ytg)),
            goal_to_go: ytg <= 10,
            yards_to_goal: Some(ytg),
            is_red_zone: false,
            is_try: false,
            ..Default::default()
        };
    }

    fn abbr(&self, s: Side) -> String {
        self.g.team(s).abbr.clone()
    }

    fn kickoff(&mut self, receiving: Side) {
        self.g.situation = Situation {
            possession: Some(receiving),
            ..Default::default()
        };
        let touchback = self.rng.chance(0.65);
        let ytg = if touchback {
            75
        } else {
            100 - self.rng.range(18.0, 40.0) as u8
        };
        let kicker = self.abbr(receiving.other());
        let text = if touchback {
            format!("{kicker} kickoff, touchback")
        } else {
            format!("{kicker} kickoff, returned to the {}", 100 - ytg)
        };
        if !touchback {
            self.g.clock_secs = self.g.clock_secs.saturating_sub(6);
        }
        self.set_ball(receiving, ytg);
        self.emit(PlayType::Kickoff, text, Some(receiving));
        // Some broadcasts go to break right after the kickoff.
        if !self.media_break("kickoff", 0.22, 120_000.0) {
            self.pause(25_000.0, 40_000.0);
        }
    }

    fn score_try(&mut self, scorer: Side) {
        self.pause(35_000.0, 55_000.0);
        self.g.situation = Situation {
            possession: Some(scorer),
            yards_to_goal: Some(3),
            is_try: true,
            ..Default::default()
        };
        let good = self.rng.chance(0.95);
        if good {
            match scorer {
                Side::Home => self.g.home_score += 1,
                Side::Away => self.g.away_score += 1,
            }
        }
        let text = format!(
            "{} extra point {}",
            self.abbr(scorer),
            if good { "is good" } else { "is no good" }
        );
        self.emit(PlayType::ExtraPoint, text, Some(scorer));
        if !self.media_break("score + PAT", 0.85, 150_000.0) {
            self.pause(30_000.0, 45_000.0);
        }
        self.kickoff(scorer.other());
    }

    /// Run the clock; returns the seconds actually run. Handles the Q2/Q4 2:00 stop.
    fn run_clock(&mut self, secs: u32) -> bool {
        let before = self.g.clock_secs;
        let mut after = before.saturating_sub(secs);
        let two_min = (self.g.period == 2 || self.g.period == 4) && before > 120 && after <= 120;
        if two_min {
            after = 120;
        }
        self.g.clock_secs = after;
        two_min
    }

    fn end_of_period(&mut self) -> bool {
        // Returns true if the game is over.
        match self.g.period {
            1 | 3 => {
                self.pause(8_000.0, 15_000.0);
                self.emit(
                    PlayType::EndPeriod,
                    format!(
                        "End of {} quarter",
                        ["", "1st", "", "3rd"][usize::from(self.g.period)]
                    ),
                    None,
                );
                self.media_break("end of quarter", 1.0, 165_000.0);
                self.g.period += 1;
                self.g.clock_secs = 900;
                self.scoreboard();
                false
            }
            2 => {
                self.pause(8_000.0, 15_000.0);
                self.emit(PlayType::EndHalf, "End of Half".into(), None);
                self.g.status = GameStatus::Halftime;
                self.g.situation = Situation::default();
                self.scoreboard();
                let start = self.w + 2_000;
                let end = start + 18 * 60_000 + self.rng.range(-30_000.0, 60_000.0) as Millis;
                self.truth.push(TruthBreak {
                    game_id: self.spec.id.clone(),
                    start,
                    end,
                    cause: "halftime".into(),
                });
                self.w = end + 15_000;
                self.g.status = GameStatus::InProgress;
                self.g.period = 3;
                self.g.clock_secs = 900;
                self.timeouts = [3, 3];
                self.scoreboard();
                self.kickoff(Side::Home);
                false
            }
            _ => {
                if self.g.home_score == self.g.away_score {
                    // Simplified overtime: one field goal decides it.
                    self.media_break("end of regulation", 1.0, 150_000.0);
                    self.g.period = 5;
                    self.g.clock_secs = 0;
                    let winner = if self.rng.chance(pregame_wp(-self.spec.true_edge_home)) {
                        Side::Home
                    } else {
                        Side::Away
                    };
                    self.set_ball(winner, 8);
                    self.scoreboard();
                    self.pause(60_000.0, 120_000.0);
                    match winner {
                        Side::Home => self.g.home_score += 3,
                        Side::Away => self.g.away_score += 3,
                    }
                    let t = format!("{} 25-yd field goal is good", self.abbr(winner));
                    self.emit(PlayType::FieldGoalGood, t, Some(winner));
                }
                self.advance(10_000.0);
                self.g.status = GameStatus::Final;
                self.g.situation = Situation::default();
                self.emit(PlayType::EndGame, "End of Game".into(), None);
                self.scoreboard();
                true
            }
        }
    }

    fn run(mut self) -> (Vec<FixtureEvent>, Vec<TruthBreak>) {
        self.w = self.spec.kickoff_at;
        self.g.status = GameStatus::InProgress;
        self.g.period = 1;
        self.g.clock_secs = 900;
        self.scoreboard();
        self.kickoff(Side::Away);
        let mut guard = 0;
        loop {
            guard += 1;
            if guard > 2_000 {
                break;
            }
            if self.g.clock_secs == 0 {
                if self.end_of_period() {
                    break;
                }
                continue;
            }
            let off = self.g.situation.possession.unwrap_or(Side::Away);
            let def = off.other();
            let ytg = self.g.situation.yards_to_goal.unwrap_or(75);
            let down = self.g.situation.down.unwrap_or(1);
            let dist = self.g.situation.distance.unwrap_or(10);

            // Late-game defensive timeout by the trailing team.
            let late = self.g.period == 4 && self.g.clock_secs < 300;
            let di = Self::side_idx(def);
            if late && self.g.margin(def) < 0 && self.timeouts[di] > 0 && self.rng.chance(0.18) {
                self.timeouts[di] -= 1;
                self.advance(8_000.0);
                let t = format!(
                    "Timeout {}, clock {}",
                    self.g.team(def).name,
                    crate::director::caption::clock(self.g.clock_secs)
                );
                self.emit(PlayType::Timeout, t, Some(def));
                if !self.media_break("team timeout", 0.35, 120_000.0) {
                    self.pause(55_000.0, 75_000.0);
                }
            }
            // Injury stoppage: looks like a break in the data, isn't one.
            if self.rng.chance(0.007) {
                self.pause(70_000.0, 95_000.0);
            }

            // 4th down decisions.
            if down == 4 {
                let fg_dist = u32::from(ytg) + 17;
                let go = dist <= 1 && ytg < 55
                    || late && self.g.margin(off) < 0 && self.g.margin(off) > -9;
                if !go && fg_dist <= 52 {
                    self.pause(30_000.0, 45_000.0);
                    self.run_clock(5);
                    let p = (1.08 - fg_dist as f32 / 62.0).clamp(0.2, 0.97);
                    if self.rng.chance(p) {
                        match off {
                            Side::Home => self.g.home_score += 3,
                            Side::Away => self.g.away_score += 3,
                        }
                        let t = format!("{} {fg_dist}-yd field goal is good", self.abbr(off));
                        self.emit(PlayType::FieldGoalGood, t, Some(off));
                        if !self.media_break("score", 0.8, 150_000.0) {
                            self.pause(30_000.0, 45_000.0);
                        }
                        self.kickoff(def);
                    } else {
                        let t = format!("{} {fg_dist}-yd field goal is no good", self.abbr(off));
                        self.set_ball(def, (100u8.saturating_sub(ytg + 7)).max(20));
                        self.emit(PlayType::FieldGoalMissed, t, Some(off));
                        if !self.media_break("change of possession", 0.3, 120_000.0) {
                            self.pause(30_000.0, 45_000.0);
                        }
                    }
                    continue;
                }
                if !go {
                    self.pause(30_000.0, 45_000.0);
                    self.run_clock(8);
                    let net = self.rng.range(36.0, 46.0) as i32;
                    let land = i32::from(ytg) - net;
                    let new_ytg = if land <= 0 {
                        80
                    } else {
                        (100 - land).clamp(1, 99) as u8
                    };
                    let t = format!("{} punt", self.abbr(off));
                    self.set_ball(def, new_ytg);
                    self.emit(PlayType::Punt, t, Some(off));
                    if !self.media_break("change of possession", 0.3, 120_000.0) {
                        self.pause(30_000.0, 45_000.0);
                    }
                    continue;
                }
            }

            // Scrimmage play.
            self.pause(24_000.0, 48_000.0);
            if self.rng.chance(0.022) {
                let secs = self.rng.range(5.0, 12.0) as u32;
                let two = self.run_clock(secs);
                let spot = (i32::from(ytg) - self.rng.range(0.0, 12.0) as i32).clamp(1, 99) as u8;
                self.set_ball(def, 100 - spot);
                let t = format!("{} pass intercepted", self.abbr(off));
                self.emit(PlayType::Turnover, t, Some(off));
                if two || !self.media_break("change of possession", 0.3, 120_000.0) {
                    if two {
                        self.media_break("2:00 mark", 0.95, 150_000.0);
                    }
                    self.pause(25_000.0, 40_000.0);
                }
                continue;
            }
            let edge = self.edge_for(off);
            let pass = self.rng.chance(0.5);
            let (ptype, gain, secs) = if pass && self.rng.chance(0.06) {
                (PlayType::Sack, -(self.rng.range(4.0, 10.0) as i32), 30)
            } else if pass && self.rng.chance(0.33) {
                (PlayType::Pass, 0, 6)
            } else {
                let mut g = self.rng.normal(4.6 + 0.07 * edge, 5.5);
                if self.rng.chance(0.06) {
                    g += self.rng.range(15.0, 55.0);
                }
                let pt = if pass { PlayType::Pass } else { PlayType::Rush };
                (pt, g.round() as i32, self.rng.range(25.0, 40.0) as u32)
            };
            let two_min = self.run_clock(secs);
            let new_ytg = i32::from(ytg) - gain;
            let name = self.abbr(off);
            if new_ytg <= 0 {
                // Touchdown.
                match off {
                    Side::Home => self.g.home_score += 6,
                    Side::Away => self.g.away_score += 6,
                }
                self.g.situation.yards_to_goal = Some(ytg);
                let how = if ptype == PlayType::Pass {
                    "pass"
                } else {
                    "rush"
                };
                self.emit(
                    PlayType::Touchdown,
                    format!("{name} {how} for {ytg} yds, TOUCHDOWN"),
                    Some(off),
                );
                self.score_try(off);
                continue;
            }
            if new_ytg >= 100 {
                // Safety.
                match def {
                    Side::Home => self.g.home_score += 2,
                    Side::Away => self.g.away_score += 2,
                }
                self.emit(
                    PlayType::Safety,
                    format!("{name} tackled in the end zone, safety"),
                    Some(off),
                );
                self.media_break("score", 0.8, 150_000.0);
                self.kickoff(def);
                continue;
            }
            let new_ytg = new_ytg as u8;
            let text = match ptype {
                PlayType::Sack => format!("{name} sacked for a loss of {}", -gain),
                PlayType::Pass if gain == 0 => format!("{name} pass incomplete"),
                PlayType::Pass => format!("{name} pass complete for {gain} yds"),
                _ => format!("{name} rush for {gain} yds"),
            };
            if gain >= i32::from(dist) {
                self.set_ball(off, new_ytg);
            } else if down >= 4 {
                self.set_ball(def, 100 - new_ytg);
            } else {
                self.g.situation.down = Some(down + 1);
                self.g.situation.distance = Some((i32::from(dist) - gain).clamp(1, 99) as u8);
                self.g.situation.yards_to_goal = Some(new_ytg);
                self.g.situation.goal_to_go =
                    self.g.situation.goal_to_go || new_ytg <= 10 && down == 1;
                if self.g.situation.goal_to_go {
                    self.g.situation.distance = Some(new_ytg);
                }
            }
            self.emit(ptype, text, Some(off));
            if two_min {
                self.media_break("2:00 mark", 0.95, 150_000.0);
            }
        }
        (self.events, self.truth)
    }
}

/// Simulate every game and merge into a replay fixture.
pub fn simulate(cfg: &SimConfig) -> Fixture {
    let mut events = Vec::new();
    let mut truth = Vec::new();
    let mut games = Vec::new();
    for (i, spec) in cfg.games.iter().enumerate() {
        let home_wp = pregame_wp(spec.spread_home);
        let g = Game {
            id: spec.id.clone(),
            sport: Sport::CollegeFootball,
            home: spec.home.clone(),
            away: spec.away.clone(),
            home_score: 0,
            away_score: 0,
            status: GameStatus::Scheduled,
            period: 0,
            clock_secs: 900,
            situation: Situation::default(),
            win_prob: Some(WinProb::new(home_wp)),
            pregame: Some(Pregame {
                game_id: spec.id.clone(),
                home_wp,
                spread: Some(spec.spread_home),
                season_type: None,
            }),
            broadcasts: vec![Broadcast {
                name: spec.broadcast.clone(),
            }],
            last_play_text: None,
            starts_at: None,
            baseball: None,
            season_type: None,
            note: None,
            soccer: None,
            team_stats: Vec::new(),
            league: None,
            tournament_id: None,
            matchup_info: None,
            fight_card: None,
        };
        games.push(g.clone());
        let sim = GameSim {
            spec,
            rng: Rng::new(cfg.seed.wrapping_add(i as u64 * 7_919)),
            g,
            w: spec.kickoff_at,
            seq: 0,
            events: vec![],
            truth: vec![],
            timeouts: [3, 3],
        };
        let (ev, tr) = sim.run();
        events.extend(ev);
        truth.extend(tr);
    }
    events.sort_by_key(FixtureEvent::at);
    truth.sort_by_key(|t| (t.start, t.game_id.clone()));
    let start_ms = cfg.games.iter().map(|g| g.kickoff_at).min().unwrap_or(0);
    let end_ms = events.last().map(FixtureEvent::at).unwrap_or(start_ms) + 60_000;
    Fixture {
        name: cfg.name.clone(),
        note: "Synthetic, fictional slate generated by endzone-core::sim. Placeholder data only."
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

    #[test]
    fn rng_is_deterministic_and_bounded() {
        let mut a = Rng::new(7);
        let mut b = Rng::new(7);
        for _ in 0..100 {
            let x = a.f();
            assert_eq!(x, b.f());
            assert!((0.0..1.0).contains(&x));
        }
        assert_ne!(Rng::new(1).next_u64(), Rng::new(2).next_u64());
    }

    #[test]
    fn wp_model_is_sane() {
        assert!(pregame_wp(24.0) < 0.1);
        assert!(pregame_wp(-24.0) > 0.9);
        assert!((pregame_wp(0.0) - 0.5).abs() < 1e-6);
    }

    #[test]
    fn simulated_games_finish_with_plausible_structure() {
        let fx = simulate(&demo::saturday_config(11));
        assert_eq!(fx.games.len(), 8);
        for g in &fx.games {
            let plays: Vec<&Play> = fx
                .events
                .iter()
                .filter_map(|e| match e {
                    FixtureEvent::Play { play, .. } if play.game_id == g.id => Some(play),
                    _ => None,
                })
                .collect();
            assert!(
                plays.len() > 100 && plays.len() < 260,
                "{} plays {}",
                g.id,
                plays.len()
            );
            assert_eq!(plays.last().unwrap().play_type, PlayType::EndGame);
            let breaks = fx.truth_breaks.iter().filter(|t| t.game_id == g.id).count();
            assert!((8..=30).contains(&breaks), "{} breaks {breaks}", g.id);
            assert!(fx
                .truth_breaks
                .iter()
                .any(|t| t.game_id == g.id && t.cause == "halftime"));
        }
        // Events are time-ordered.
        assert!(fx.events.windows(2).all(|w| w[0].at() <= w[1].at()));
        // Same seed, same fixture.
        assert_eq!(fx, simulate(&demo::saturday_config(11)));
    }
}
