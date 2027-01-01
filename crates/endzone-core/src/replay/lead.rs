//! How long before an exciting play the switch to it lands, on the stream the viewer sees (ez-082).
//!
//! Measured against the fixture's own plays, not against what the director believes. Not gated.

use super::{Fixture, FixtureEvent};
use crate::director::config::BigMomentConfig;
use crate::director::{AutoStyle, Decision, DecisionKind};
use crate::engine::UiSnapshot;
use crate::model::{GameId, Millis};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// A simulated play takes this long. Football stamps it at the snap, baseball's board at its end.
pub const SIM_PLAY_MS: u64 = 8_000;

/// Switches by how long before the play they landed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Leads {
    pub n: usize,
    /// At least [`BigMomentConfig::MIN_LEAD_MS`] before the play started.
    pub in_time: usize,
    /// Before it started, but less than that.
    pub short: usize,
    /// While it was on, or after it.
    pub late: usize,
    /// Not in time, although the feed had the play early enough.
    pub avoidable: usize,
    /// Sum and minimum of the leads that were in time.
    pub lead_ms: u64,
    pub least_ms: Option<u64>,
}

impl Leads {
    /// `lead`: start of the play on the stream minus the switch. `known`: start minus the moment the
    /// feed had it.
    fn add(&mut self, lead: i64, known: i64) {
        let min = BigMomentConfig::MIN_LEAD_MS as i64;
        self.n += 1;
        if lead >= min {
            self.in_time += 1;
            self.lead_ms += lead as u64;
            self.least_ms = Some(self.least_ms.map_or(lead as u64, |l| l.min(lead as u64)));
            return;
        }
        if lead > 0 {
            self.short += 1;
        } else {
            self.late += 1;
        }
        self.avoidable += usize::from(known >= min);
    }

    pub fn merge(&mut self, o: Leads) {
        self.n += o.n;
        self.in_time += o.in_time;
        self.short += o.short;
        self.late += o.late;
        self.avoidable += o.avoidable;
        self.lead_ms += o.lead_ms;
        self.least_ms = [self.least_ms, o.least_ms].into_iter().flatten().min();
    }

    fn words(&self) -> String {
        format!(
            "{}: {} at least 10 s before the play ({:.1} s on average), {} closer to it, {} after it started. {} missed the 10 s though the feed had the play in time",
            self.n,
            self.in_time,
            self.lead_ms as f64 / self.in_time.max(1) as f64 / 1_000.0,
            self.short,
            self.late,
            self.avoidable
        )
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LeadTiming {
    /// Big-moment cuts, against the scoring play they were for.
    pub moments: Leads,
    /// FeatureScore cuts to a game whose next play could decide it, against that play (football).
    pub situations: Leads,
    /// Auto going to one game for a big moment, against the next play (football).
    pub focus: Leads,
    /// Back to the game a big-moment cut left, within a minute of the moment.
    pub moment_returns: usize,
}

impl LeadTiming {
    pub fn add(&mut self, o: LeadTiming) {
        self.moments.merge(o.moments);
        self.situations.merge(o.situations);
        self.focus.merge(o.focus);
        self.moment_returns += o.moment_returns;
    }

    pub fn words(&self) -> String {
        format!(
            "- Big-moment cuts, {}\n- Cuts to a game whose next play could decide it, {}\n- Auto going to one game for a big moment, {}\n- {} big-moment cuts went back within a minute of the moment\n",
            self.moments.words(),
            self.situations.words(),
            self.focus.words(),
            self.moment_returns
        )
    }
}

/// One play of the fixture, in data time.
#[derive(Debug, Clone, Copy)]
struct TruePlay {
    start: Millis,
    /// When the feed had its result.
    known: Millis,
    scoring: bool,
}

/// A switch for a big moment that is still ahead: when, to which tile, and when the director expects
/// its play to start there.
#[derive(Debug, Clone, Copy)]
struct Ahead {
    at: Millis,
    tile: u8,
    play_at: Option<Millis>,
}

/// Watches a replay and measures it at the end.
pub(super) struct LeadWatch {
    plays: BTreeMap<GameId, Vec<TruePlay>>,
    football: bool,
    /// The feature going to a tile with a big moment ahead, and Auto going to one alone.
    situations: Vec<Ahead>,
    focus: Vec<Ahead>,
    was_focus: bool,
}

impl LeadWatch {
    /// `known_at`: when the feed has what happened at a data time.
    pub(super) fn new(fx: &Fixture, known_at: impl Fn(Millis) -> Millis) -> Self {
        let football = fx.games.iter().all(|g| g.sport.is_football());
        let mut plays: BTreeMap<GameId, Vec<TruePlay>> = BTreeMap::new();
        let mut score: BTreeMap<GameId, (u16, u16)> = BTreeMap::new();
        for ev in &fx.events {
            match ev {
                FixtureEvent::Play { at, game, play, .. } if play.play_type.is_snap() => {
                    plays.entry(game.id.clone()).or_default().push(TruePlay {
                        start: *at,
                        known: known_at(*at),
                        scoring: play.is_scoring(),
                    });
                }
                FixtureEvent::Scoreboard { at, games } if !football => {
                    for g in games {
                        let now = (g.away_score, g.home_score);
                        let before = score.insert(g.id.clone(), now).unwrap_or(now);
                        plays.entry(g.id.clone()).or_default().push(TruePlay {
                            start: at.saturating_sub(SIM_PLAY_MS),
                            known: known_at(*at),
                            scoring: before != now,
                        });
                    }
                }
                _ => {}
            }
        }
        Self {
            plays,
            football,
            situations: vec![],
            focus: vec![],
            was_focus: false,
        }
    }

    pub(super) fn tick(&mut self, t: Millis, snap: &UiSnapshot, switched: bool) {
        let focus = snap.auto_style == AutoStyle::Focus;
        let row = snap.scores.iter().find(|r| Some(r.tile) == snap.featured);
        if let Some(r) = row.filter(|r| r.moment_next) {
            let ahead = Ahead {
                at: t,
                tile: r.tile,
                play_at: r.moment_play_at,
            };
            if switched {
                self.situations.push(ahead);
            }
            if focus && !self.was_focus {
                self.focus.push(ahead);
            }
        }
        self.was_focus = focus;
    }

    pub(super) fn finish(self, fx: &Fixture, decisions: &[Decision]) -> LeadTiming {
        let mut out = LeadTiming::default();
        let moment_at: Vec<Millis> = decisions
            .iter()
            .filter(|d| d.kind == DecisionKind::BigMoment)
            .map(|d| d.at)
            .collect();
        // Against the play the director expects when the feed has it, else against the next one on the
        // stream, or the one that is on. For a cut (`deciding`), one that the feed already has as an
        // ordinary play is not what the cut is for.
        let ahead = |a: &Ahead, deciding: bool| -> Option<(i64, i64)> {
            let spec = fx.tiles.iter().find(|x| x.index == a.tile)?;
            let plays = self.plays.get(&spec.game_id)?;
            let starts = |p: &TruePlay| p.start + spec.delay_ms;
            let lead = |p: &TruePlay| starts(p) as i64 - a.at as i64;
            let in_feed = |p: &&TruePlay| Some(starts(p)) == a.play_at && p.known <= a.at;
            if let Some(p) = plays
                .iter()
                .find(in_feed)
                .filter(|p| !deciding || p.scoring)
            {
                return Some((lead(p), starts(p) as i64 - p.known as i64));
            }
            let i = plays.iter().position(|p| {
                let ordinary = deciding && !p.scoring && p.known <= a.at;
                starts(p) + SIM_PLAY_MS > a.at && !ordinary
            })?;
            // The situation is known once the play before it is.
            let known = i.checked_sub(1).map_or(0, |i| plays[i].known);
            Some((lead(&plays[i]), starts(&plays[i]) as i64 - known as i64))
        };
        if self.football {
            let cuts = self
                .situations
                .iter()
                .filter(|a| !moment_at.contains(&a.at));
            for (lead, known) in cuts.filter_map(|a| ahead(a, true)) {
                out.situations.add(lead, known);
            }
            for (lead, known) in self.focus.iter().filter_map(|a| ahead(a, false)) {
                out.focus.add(lead, known);
            }
        }
        for (i, d) in decisions.iter().enumerate() {
            let (DecisionKind::BigMoment, Some(m)) = (d.kind, &d.big_moment) else {
                continue;
            };
            let Some(spec) = fx.tiles.iter().find(|x| x.index == d.to) else {
                continue;
            };
            let play = self.plays.get(&d.game_id).and_then(|plays| {
                let data = |on_stream: Millis| on_stream.saturating_sub(spec.delay_ms);
                // The very play when the feed stamps it, else the score that the board showed.
                let stamped = plays.iter().find(|p| p.start == data(m.play_at));
                let scored = |p: &&TruePlay| p.scoring && p.start <= data(m.air_at);
                stamped.or_else(|| plays.iter().rev().find(scored))
            });
            if let Some(p) = play {
                let start = (p.start + spec.delay_ms) as i64;
                out.moments.add(start - d.at as i64, start - p.known as i64);
            }
            out.moment_returns += usize::from(decisions.get(i + 1).is_some_and(|n| {
                Some(n.to) == d.from
                    && n.kind == DecisionKind::Switch
                    && n.at <= m.air_at.max(d.at) + super::QUICK_RETURN_MS
            }));
        }
        out
    }
}
