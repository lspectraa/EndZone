//! Takes games that are over, or that have been open too long, off the multiview and out of Sources
//! (ez-087). The rules live in `endzone_core::open_times`; this applies them to the saved session:
//! once before the first snapshot, and then on every tick, which is once a second and also the
//! first thing after the computer or the phone wakes up. A tile the user removes goes the same way
//! (ez-088). ADR-019, see docs/adrs/019-old-games.md.

use super::{Mode, Runtime};
use endzone_core::data::slate::Slate;
use endzone_core::model::{Game, GameStatus, Millis};
use endzone_core::open_times::{Removal, RemovalReason, MAX_OPEN_MS};
use std::collections::BTreeSet;
use std::sync::Arc;

/// How often the saved streams that are on no tile are looked through.
const SOURCE_SWEEP_MS: Millis = 60_000;

/// How long a start waits for the boards before a saved tile is shown with its game unknown, and
/// before a saved stream can be called old for naming no game on them.
const FIRST_BOARDS_MS: Millis = 5_000;

/// How many removals Settings › Diagnostics gets. It lists as many events of any kind.
const REMOVALS_SHOWN: usize = 32;

impl Runtime {
    /// Before the first snapshot: drop the saved tiles that are old by the clock or whose game was
    /// already over, which needs no connection. The others wait for the boards to have their game
    /// ([`Runtime::waiting_tiles`]), so an ended one is not shown first and removed after.
    pub(super) fn close_old_at_start(&mut self, now: Millis) {
        let mut changed = self.stored.session.stamp_loaded(now);
        for (index, reason) in self.stored.session.ended_before() {
            changed |= self.retire_tile(now, index, reason);
        }
        for index in self.stored.session.open_too_long(now, |_| false) {
            changed |= self.retire_tile(now, index, RemovalReason::OpenTooLong);
        }
        let ready = now.saturating_add(FIRST_BOARDS_MS);
        self.sweep_at = ready;
        self.hold_until = self.live_adapter().map(|_| ready);
        if changed {
            self.sync_entries();
            let _ = self.store.save(&self.stored);
        }
    }

    /// Note the times and the games, and take out what is old. True when something was.
    pub(super) fn close_old_games(&mut self, now: Millis) -> bool {
        let session = &mut self.stored.session;
        let mut noted = session.stamp_open(now);
        let mut due = Vec::new();
        if let Mode::Live { engine, .. } = &self.mode {
            noted |= session.note_games(now, &engine.tiles, &engine.slate);
            due = session.open_too_long(now, |index| {
                let t = engine.tiles.iter().find(|t| t.index == index);
                t.is_some_and(|t| t.game_id.is_some())
            });
        }
        let mut removed = false;
        for index in due {
            removed |= self.retire_tile(now, index, RemovalReason::OpenTooLong);
            self.note_closed();
        }
        removed |= self.sweep_sources(now);
        if removed {
            self.sync_entries();
        }
        if removed || noted {
            let _ = self.store.save(&self.stored);
        }
        removed
    }

    /// Free a tile and log why. Its stream leaves Sources when it is that game's own.
    pub(super) fn retire_tile(&mut self, now: Millis, index: u8, reason: RemovalReason) -> bool {
        let game = self.game_at(index);
        let session = &mut self.stored.session;
        let tile = session.tiles.iter().find(|t| t.index == index);
        let source = tile.and_then(|t| t.source_id.clone());
        if session
            .retire(index, now, reason, game.as_deref())
            .is_none()
        {
            return false;
        }
        if let Some(id) = source {
            self.watched.remove(&id);
        }
        if let Mode::Live { engine, .. } = &mut self.mode {
            // The pin was for this game, not for the next one on the same tile.
            if engine.director.pinned() == Some(index) {
                engine.director.unpin(now);
            }
            // So was a game mapped by hand, which would stay on a tile that only shows scores.
            for t in engine.tiles.iter_mut().filter(|t| t.index == index) {
                (t.game_id, t.matched_by) = (None, None);
            }
        }
        // Other saved streams of this game are old as well.
        self.sweep_at = self.sweep_at.min(now.max(self.hold_until.unwrap_or(0)));
        true
    }

    fn game_at(&self, index: u8) -> Option<Arc<Game>> {
        let Mode::Live { engine, .. } = &self.mode else {
            return None;
        };
        let t = engine.tiles.iter().find(|t| t.index == index)?;
        engine.slate.shared_game(t.game_id.as_deref()?).cloned()
    }

    /// Say why a tile closed, unless there is something else to say. A final has its own line.
    pub(super) fn note_closed(&mut self) {
        let Some(r) = self.stored.session.removals.last() else {
            return;
        };
        let text = match r.reason {
            RemovalReason::OpenTooLong => {
                let hours = MAX_OPEN_MS / 3_600_000;
                format!("Closed after {hours} hours · {}", r.name)
            }
            RemovalReason::CalledOff => format!("Called off · {}", r.name),
            RemovalReason::Ended | RemovalReason::OffBoard | RemovalReason::ByUser => return,
        };
        self.notice.get_or_insert(text);
    }

    /// Take saved streams that are on no tile out of Sources once their game is over.
    fn sweep_sources(&mut self, now: Millis) -> bool {
        if now < self.sweep_at {
            return false;
        }
        self.sweep_at = now.saturating_add(SOURCE_SWEEP_MS);
        let none = Slate::new();
        let slate = match &self.mode {
            // The boards say which games are still to come. Without any, a stream is not judged.
            Mode::Live { engine, poller }
                if poller.is_some() && engine.slate.games().next().is_none() =>
            {
                return false
            }
            Mode::Live { engine, .. } => &engine.slate,
            Mode::Demo { .. } => &none,
        };
        let games: Vec<&Game> = slate.games().collect();
        self.matches
            .sync(&self.stored.session.sources.sources, &games);
        let old = self.stored.session.old_sources(now, slate, &self.matches);
        let old: Vec<_> = old
            .into_iter()
            .map(|(id, reason, game)| {
                let game = game.and_then(|g| slate.shared_game(&g).cloned());
                (id, reason, game)
            })
            .collect();
        let removed = !old.is_empty();
        for (id, reason, game) in old {
            self.retire_source(now, &id, reason, game.as_deref());
        }
        // A tile can have been matched to its ended game here.
        self.refresh_tiles();
        removed
    }

    pub(super) fn retire_source(
        &mut self,
        now: Millis,
        id: &str,
        reason: RemovalReason,
        game: Option<&Game>,
    ) -> bool {
        self.watched.remove(id);
        self.stored.session.retire_source(id, now, reason, game)
    }

    /// Saved tiles whose game is on no board yet, right after a start. It may be one that ended
    /// while the app was closed, so the tile is not shown until the boards have answered.
    pub(super) fn waiting_tiles(&self) -> BTreeSet<u8> {
        if self.hold_until.is_none() {
            return BTreeSet::new();
        }
        let session = &self.stored.session;
        let missing = self.missing_games();
        let waits = session.tiles.iter().filter(|t| {
            let game = session.opened(t).and_then(|o| o.game_id.as_ref());
            !session.kept.contains(&t.index) && game.is_some_and(|id| missing.contains(id))
        });
        waits.map(|t| t.index).collect()
    }

    /// The games saved tiles were on that are on no board. Yesterday's boards are asked for them.
    pub(super) fn missing_games(&self) -> BTreeSet<String> {
        let Mode::Live { engine, .. } = &self.mode else {
            return BTreeSet::new();
        };
        let session = &self.stored.session;
        let on = session.tiles.iter().filter_map(|t| session.opened(t));
        on.filter_map(|o| o.game_id.clone())
            .filter(|id| engine.slate.game(id).is_none())
            .collect()
    }

    /// Show the tiles that were held back at the start, as soon as their games are known, and at
    /// the latest when the wait is over or the boards cannot be read.
    pub(super) fn release_waiting(&mut self, now: Millis) {
        let Some(until) = self.hold_until else {
            return;
        };
        let can_poll = match &self.mode {
            Mode::Live {
                poller: Some(p), ..
            } => p.health.can_poll(now),
            _ => false,
        };
        if now >= until || !can_poll || self.waiting_tiles().is_empty() {
            self.hold_until = None;
        }
        self.refresh_tiles();
    }

    /// The newest removals, for Settings › Diagnostics.
    pub(super) fn recent_removals(&self) -> Vec<Removal> {
        let all = &self.stored.session.removals;
        all[all.len().saturating_sub(REMOVALS_SHOWN)..].to_vec()
    }

    /// Take out an add-on stream that names no game still to come or still on. `ended` is the one
    /// it does name, when that is on the board.
    pub(super) fn drop_stale_stream(
        &mut self,
        now: Millis,
        id: &str,
        ended: Option<&Game>,
    ) -> bool {
        let noted = self.stored.session.sources.opened.get(id);
        let reason = ended
            .and_then(|g| RemovalReason::over(g.status))
            .or_else(|| noted?.over)
            .unwrap_or(RemovalReason::OffBoard);
        self.retire_source(now, id, reason, ended)
    }
}

/// How a game that is over is logged.
pub(super) fn reason_for(status: GameStatus) -> RemovalReason {
    RemovalReason::over(status).unwrap_or(RemovalReason::Ended)
}

#[cfg(test)]
mod tests {
    use super::super::tests::{add_on_tile, espn_live, espn_on, football, rt, stream};
    use super::*;
    use crate::settings::Store;
    use endzone_core::engine::{Command, UiSnapshot};
    use endzone_core::health::FetchFailure;
    use endzone_core::model::{Board, Sport};
    use endzone_core::session::PollTarget;
    use std::path::{Path, PathBuf};
    use GameStatus::{Final, Halftime, InProgress, Postponed};

    const NOW: Millis = 1_794_679_200_000;
    const MIN: Millis = 60_000;
    const HOUR: Millis = 60 * MIN;
    const TITLE: &str = "Coldwater Tech at Ironwood State";

    /// A scoreboard answer with these games, and the tick after it. Every earlier step is in the
    /// file, so a runtime made from `dir` is the app opened again.
    fn poll(r: &mut Runtime, now: Millis, games: &[Game]) -> Arc<UiSnapshot> {
        if let Mode::Live { engine, .. } = &mut r.mode {
            engine.ingest_scoreboard(now, games.to_vec());
        }
        r.remap_if_needed(now);
        r.tick(now)
    }

    fn g(status: GameStatus) -> Game {
        football("g", status)
    }

    fn other() -> Game {
        football_named("other", "grb", "Granite Bluff", "emr", "Ember Ridge")
    }

    fn football_named(id: &str, away: &str, away_name: &str, home: &str, home_name: &str) -> Game {
        let mut g = football(id, InProgress);
        for (t, abbr, name) in [
            (&mut g.away, away, away_name),
            (&mut g.home, home, home_name),
        ] {
            (t.id, t.abbr, t.name) = (abbr.into(), abbr.to_uppercase(), name.into());
        }
        g
    }

    fn opened_again(dir: &Path, now: Millis) -> Runtime {
        Runtime::new(Store::new(dir), now)
    }

    /// The user opened a saved stream link of game "g", which is on.
    fn link_on(name: &str) -> (Runtime, PathBuf) {
        let (mut r, d) = rt(&format!("old-{name}"));
        espn_on(&mut r);
        r.add_stream_url(NOW, "https://s.example.org/a.m3u8", Some(TITLE.into()))
            .unwrap();
        r.assign_saved(NOW, "src-1").unwrap();
        let snap = poll(&mut r, NOW, &[g(InProgress)]);
        assert_eq!(snap.tiles[0].game_id.as_deref(), Some("g"));
        assert_eq!(snap.tiles[0].opened_at, Some(NOW));
        (r, d)
    }

    fn log(r: &Runtime) -> Vec<(RemovalReason, bool)> {
        let all = r.stored.session.removals.iter();
        all.map(|r| (r.reason, r.source_removed)).collect()
    }

    fn empty(r: &Runtime) -> bool {
        let s = &r.stored.session;
        !s.has_streams() && s.sources.is_empty() && s.sources.entries.is_empty()
    }

    /// Tiles with a stream. With none saved, the grid is four tiles with scores.
    fn streams(snap: &UiSnapshot) -> usize {
        snap.tiles.iter().filter(|t| t.source.is_some()).count()
    }

    fn says(snap: &UiSnapshot, text: &str) -> bool {
        snap.toasts.iter().any(|t| t.text == text)
    }

    /// The report: the stream was matched by its title, as every stream a user opens is. The final
    /// took the game off the tile, and then nothing closed the tile.
    #[test]
    fn a_game_that_ends_leaves_the_multiview_and_sources() {
        for add_on in [false, true] {
            let (mut r, d) = if add_on {
                let (mut r, d) = rt("old-ends-addon");
                espn_on(&mut r);
                poll(&mut r, NOW, &[g(InProgress)]);
                let s = stream("https://stream.example.org/a.m3u8", "A");
                add_on_tile(&mut r, NOW, &s, TITLE, "", &[], false).unwrap();
                (r, d)
            } else {
                link_on("ends-link")
            };
            let over = [g(Final), other()];
            let snap = poll(&mut r, NOW + MIN, &over);
            assert_eq!(snap.tiles[0].game_id.as_deref(), Some("g"), "{add_on}");
            // No picture says the broadcast is over. It counts once no stream is that far behind.
            let snap = poll(&mut r, NOW + 12 * MIN, &over);
            let close = snap.tiles[0].closes_at.expect("a countdown");
            assert_eq!(close, NOW + 13 * MIN);
            let snap = poll(&mut r, close, &over);
            assert!(snap.tiles.iter().all(|t| t.source.is_none()), "{add_on}");
            assert!(snap.toasts[0].text.starts_with("Final closed · CWT "));
            assert_eq!(snap.removals.len(), 1);
            assert_eq!(snap.removals[0].name, TITLE);
            assert_eq!(log(&r), [(RemovalReason::Ended, true)]);
            assert!(!r.stored.session.has_streams());
            assert!(r.stored.session.sources.sources.is_empty(), "{add_on}");
            // Not by the next boards, and not by opening the app again.
            poll(&mut r, close + MIN, &over);
            assert!(!r.stored.session.has_streams());
            let again = opened_again(&d, close + HOUR);
            assert!(!again.stored.session.has_streams());
            assert!(again.stored.session.sources.sources.is_empty());
            assert_eq!(log(&again), [(RemovalReason::Ended, true)]);
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[test]
    fn a_game_that_is_called_off_closes_too() {
        let (mut r, d) = link_on("called-off");
        let snap = poll(&mut r, NOW + MIN, &[g(Postponed)]);
        assert_eq!(snap.tiles[0].closes_at, Some(NOW + 2 * MIN));
        let snap = poll(&mut r, NOW + 2 * MIN, &[g(Postponed)]);
        assert!(streams(&snap) == 0 && empty(&r));
        assert!(says(&snap, &format!("Called off · {TITLE}")));
        assert_eq!(log(&r), [(RemovalReason::CalledOff, true)]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_tile_closes_twelve_hours_after_it_was_opened() {
        let (mut r, d) = link_on("twelve");
        // The time is the one from before the restart.
        let mut r2 = opened_again(&d, NOW + 5 * HOUR);
        let snap = poll(&mut r2, NOW + 5 * HOUR, &[g(InProgress)]);
        assert_eq!(snap.tiles[0].opened_at, Some(NOW));
        let snap = poll(&mut r2, NOW + 12 * HOUR - 1, &[g(InProgress)]);
        assert_eq!(snap.tiles.len(), 1);
        let snap = r2.tick(NOW + 12 * HOUR);
        assert!(streams(&snap) == 0 && empty(&r2));
        assert!(says(&snap, &format!("Closed after 12 hours · {TITLE}")));
        assert_eq!(log(&r2), [(RemovalReason::OpenTooLong, true)]);
        // The computer was asleep instead: the first tick after it wakes does the same. The pin
        // does not keep the tile, and does not stay for the next game on it.
        assert!(r.command(NOW + HOUR, Command::TogglePin { tile: 0 }).ok);
        let snap = r.tick(NOW + 20 * HOUR);
        assert!(streams(&snap) == 0 && empty(&r));
        assert_eq!(snap.pinned, None);
        let _ = std::fs::remove_dir_all(d);
    }

    /// Both apps announce a number once, and the phone begins after 0.
    #[test]
    fn each_tile_that_closes_is_announced() {
        let (mut r, d) = link_on("announced");
        let second = Some("Granite Bluff at Ember Ridge".to_string());
        r.add_stream_url(NOW, "https://s.example.org/b.m3u8", second)
            .unwrap();
        r.assign_saved(NOW + HOUR, "src-2").unwrap();
        let both = [g(InProgress), other()];
        poll(&mut r, NOW + HOUR, &both);
        let number = |snap: &UiSnapshot, name: &str| {
            let text = format!("Closed after 12 hours · {name}");
            let t = snap.toasts.iter().find(|t| t.text == text);
            t.map(|t| t.id).expect("a message")
        };
        let one = number(&poll(&mut r, NOW + 12 * HOUR, &both), TITLE);
        let snap = poll(&mut r, NOW + 13 * HOUR, &both);
        let two = number(&snap, "Granite Bluff at Ember Ridge");
        assert!(one > 0 && two > one, "{one} {two}");
        assert_eq!(number(&snap, TITLE), one);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn an_old_tile_is_gone_before_the_first_snapshot() {
        let (_, d) = link_on("next-day");
        // Offline: no board ever arrives.
        let mut r = opened_again(&d, NOW + 24 * HOUR);
        assert!(empty(&r), "before anything was drawn");
        assert_eq!(log(&r), [(RemovalReason::OpenTooLong, true)]);
        assert_eq!(streams(&r.tick(NOW + 24 * HOUR)), 0);
        // The removal is in the file.
        let again = opened_again(&d, NOW + 25 * HOUR);
        assert!(empty(&again));
        assert_eq!(log(&again), log(&r));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_final_seen_before_closing_the_app_is_gone_at_the_next_start() {
        let (mut r, d) = link_on("countdown");
        poll(&mut r, NOW + MIN, &[g(Final)]);
        assert!(r.stored.session.has_streams(), "still counting down");
        let r = opened_again(&d, NOW + 2 * MIN);
        assert!(empty(&r));
        assert_eq!(log(&r), [(RemovalReason::Ended, true)]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_start_waits_for_the_board_before_it_shows_a_saved_tile() {
        let later = NOW + 6 * HOUR;
        let start = |d: &Path| {
            let mut r = opened_again(d, later);
            assert_eq!(streams(&r.tick(later)), 0, "its game is not known yet");
            assert!(r.stored.session.has_streams());
            r
        };
        // It ended while the app was closed: never shown.
        let (_, d) = link_on("waits");
        let mut r = start(&d);
        assert_eq!(streams(&poll(&mut r, later + 1_000, &[g(Final)])), 0);
        assert!(empty(&r));
        assert_eq!(log(&r), [(RemovalReason::Ended, true)]);
        let _ = std::fs::remove_dir_all(&d);
        // Still on: shown with the board.
        let (_, d) = link_on("waits");
        let mut r = start(&d);
        // Another sport's board says nothing about it.
        assert_eq!(streams(&poll(&mut r, later + 500, &[other()])), 0);
        assert_eq!(poll(&mut r, later + 1_000, &[g(InProgress)]).tiles.len(), 1);
        // No answer: shown when the wait is over, or at once when the feed is known to be down.
        let mut r = start(&d);
        assert_eq!(streams(&r.tick(later + FIRST_BOARDS_MS - 1)), 0);
        assert_eq!(r.tick(later + FIRST_BOARDS_MS).tiles.len(), 1);
        let mut r = start(&d);
        let job = r.due_jobs(later).remove(0);
        let host = "site.example.org".to_string();
        r.ingest(later + 100, &job, Err(FetchFailure::Offline { host }));
        assert_eq!(r.tick(later + 101).tiles.len(), 1);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn yesterdays_board_says_how_a_saved_tiles_game_ended() {
        let board = |id: &str| {
            serde_json::json!({"events": [{
                "id": id, "date": "2026-11-13T23:30Z",
                "competitions": [{
                    "status": {"period": 4, "displayClock": "0:00",
                               "type": {"name": "STATUS_FINAL", "state": "post"}},
                    "competitors": [
                        {"homeAway": "home", "score": "100", "team":
                            {"id": "1", "abbreviation": "IWS", "displayName": "Ironwood State"}},
                        {"homeAway": "away", "score": "98", "team":
                            {"id": "2", "abbreviation": "CWT", "displayName": "Coldwater Tech"}},
                    ]
                }]
            }]})
            .to_string()
        };
        let (mut r, d) = espn_live("old-yesterday");
        r.add_stream_url(NOW, "https://s.example.org/a.m3u8", Some(TITLE.into()))
            .unwrap();
        r.assign_saved(NOW, "src-1").unwrap();
        let hoops = Sport::Basketball;
        poll(
            &mut r,
            NOW,
            &[Game {
                sport: hoops,
                ..g(InProgress)
            }],
        );
        let later = NOW + 11 * HOUR;
        let mut r = opened_again(&d, later);
        r.tick(later);
        let jobs = r.due_jobs(later);
        let job = jobs
            .iter()
            .find(|j| {
                let of = PollTarget::PreviousDay(Board::of(hoops));
                matches!(&j.kind, super::super::JobKind::Data(t) if *t == of)
            })
            .expect("yesterday's board is asked for");
        r.ingest(later + 1_000, job, Ok(board("g")));
        assert_eq!(streams(&r.tick(later + 1_000)), 0);
        assert!(empty(&r));
        assert_eq!(log(&r), [(RemovalReason::Ended, true)]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_kept_final_stays_until_the_twelve_hours_are_over() {
        let (mut r, d) = link_on("kept");
        poll(&mut r, NOW + MIN, &[g(Final)]);
        poll(&mut r, NOW + 12 * MIN, &[g(Final)]);
        let keep = r.command(NOW + 12 * MIN + 1, Command::KeepStream { tile: 0 });
        assert!(keep.ok, "{keep:?}");
        poll(&mut r, NOW + HOUR, &[g(Final)]);
        let mut r = opened_again(&d, NOW + 2 * HOUR);
        for at in [NOW + 2 * HOUR, NOW + 3 * HOUR, NOW + 12 * HOUR - 1] {
            let snap = poll(&mut r, at, &[g(Final)]);
            assert_eq!(snap.tiles.len(), 1);
            assert_eq!(snap.tiles[0].closes_at, None);
            // A command in between does not lose it (it copies the engine's list of kept tiles).
            r.command(at, Command::SetAudioTile { tile: 0 });
            assert!(r.stored.session.kept.contains(&0));
        }
        let mut again = opened_again(&d, NOW + 12 * HOUR);
        assert_eq!(streams(&r.tick(NOW + 12 * HOUR)), 0);
        for r in [&mut r, &mut again] {
            assert!(empty(r) && r.stored.session.kept.is_empty());
            assert_eq!(log(r), [(RemovalReason::OpenTooLong, true)]);
        }
        let _ = std::fs::remove_dir_all(d);
    }

    /// The board never ends the game, and a saved channel and a pin both still name it.
    #[test]
    fn a_removed_game_does_not_open_by_itself_again() {
        let (mut r, d) = link_on("barred");
        let hint = Some("Coldwater Tech".to_string());
        r.add_stream_url(NOW, "https://s.example.org/b.m3u8", hint)
            .unwrap();
        let pins = &mut r.stored.session.sources.pins;
        pins.insert("g".into(), "src-2".into());
        let gone = NOW + 12 * HOUR;
        assert_eq!(poll(&mut r, gone - 1, &[g(InProgress)]).tiles.len(), 1);
        // Not with its score only either.
        for at in [gone, gone + MIN, gone + HOUR] {
            assert_eq!(streams(&poll(&mut r, at, &[g(InProgress)])), 0);
        }
        let left = &r.stored.session.sources;
        assert_eq!(left.len(), 1, "the channel is not this game's own stream");
        let mut r = opened_again(&d, gone + 2 * HOUR);
        assert_eq!(streams(&poll(&mut r, gone + 2 * HOUR, &[g(InProgress)])), 0);
        // By hand it opens, and has its own twelve hours.
        r.assign_saved(gone + 2 * HOUR, "src-2").unwrap();
        let snap = poll(&mut r, gone + 3 * HOUR, &[g(InProgress)]);
        assert_eq!(snap.tiles[0].game_id.as_deref(), Some("g"));
        assert!(r.stored.session.barred().is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_break_off_the_grid_does_not_start_the_time_again() {
        let (mut r, d) = rt("old-break");
        espn_on(&mut r);
        // Saved only. It opens by itself when the game is on, and leaves for halftime.
        r.add_stream_url(NOW, "https://s.example.org/a.m3u8", Some(TITLE.into()))
            .unwrap();
        poll(&mut r, NOW, &[g(InProgress)]);
        let at = |h: u64| NOW + h * HOUR;
        assert_eq!(poll(&mut r, NOW + MIN, &[g(InProgress)]).tiles.len(), 1);
        assert_eq!(streams(&poll(&mut r, at(1), &[g(Halftime)])), 0);
        let snap = poll(&mut r, at(2), &[g(InProgress)]);
        let opened = snap.tiles[0].opened_at.unwrap();
        assert!(opened <= NOW + MIN, "{}", opened - NOW);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_file_from_before_the_times_keeps_its_tiles_for_twelve_hours() {
        let (r, d) = link_on("upgrade");
        r.persist();
        let path = d.join("settings.json");
        let mut file: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let session = file["session"].as_object_mut().unwrap();
        session.remove("removals").unwrap();
        let sources = session["sources"].as_object_mut().unwrap();
        sources.remove("opened").unwrap();
        for e in sources["entries"].as_array_mut().unwrap() {
            e.as_object_mut().unwrap().remove("addedAt").unwrap();
        }
        std::fs::write(&path, file.to_string()).unwrap();
        // Three days later, with the new version: not removed at once, and not kept for ever.
        let day3 = NOW + 72 * HOUR;
        let mut r = opened_again(&d, day3);
        assert_eq!(r.tick(day3).tiles.len(), 1);
        let mut r = opened_again(&d, day3 + 11 * HOUR);
        assert_eq!(r.tick(day3 + 11 * HOUR).tiles.len(), 1);
        assert_eq!(streams(&r.tick(day3 + 12 * HOUR)), 0);
        assert!(empty(&r));
        let _ = std::fs::remove_dir_all(&d);
        // A board that has the game as over does not wait for that.
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(&path, file.to_string()).unwrap();
        let mut r = opened_again(&d, day3);
        for s in 0..8 {
            poll(&mut r, day3 + s * 1_000, &[g(Final), other()]);
        }
        assert!(empty(&r));
        assert_eq!(log(&r), [(RemovalReason::Ended, true)]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_network_stays_and_a_saved_stream_of_an_ended_game_goes() {
        let (mut r, d) = rt("old-network");
        espn_on(&mut r);
        poll(&mut r, NOW, &[g(GameStatus::Scheduled), other()]);
        let s = stream("https://stream.example.org/n.m3u8", "N");
        add_on_tile(&mut r, NOW, &s, "Example Network", "", &[], true).unwrap();
        // Paused, so it never opens by itself.
        r.add_stream_url(NOW, "https://s.example.org/a.m3u8", Some(TITLE.into()))
            .unwrap();
        for e in &mut r.stored.session.sources.entries {
            e.enabled = e.kind != endzone_core::sources::entries::EntryKind::StreamLink;
        }
        assert_eq!(r.stored.session.sources.len(), 2);
        for h in [0, 1, 2, 14] {
            let status = if h < 2 { InProgress } else { Final };
            let snap = poll(&mut r, NOW + h * HOUR, &[g(status), other()]);
            assert_eq!(snap.tiles.len(), 1, "{h}");
            assert!(snap.tiles[0].linear);
        }
        assert_eq!(log(&r), [(RemovalReason::Ended, true)]);
        assert_eq!(r.stored.session.removals[0].tile, None);
        assert_eq!(r.stored.session.sources.len(), 1, "the network");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn an_add_on_stream_of_a_game_off_the_board_is_logged() {
        let (mut r, d) = rt("old-off-board");
        espn_on(&mut r);
        poll(&mut r, NOW, &[g(InProgress)]);
        let s = stream("https://stream.example.org/a.m3u8", "A");
        add_on_tile(&mut r, NOW, &s, TITLE, "", &[], false).unwrap();
        r.assign_source(NOW + MIN, 0, None).unwrap();
        let next = opened_again(&d, NOW + 6 * HOUR);
        drop(r);
        let mut r = next;
        poll(&mut r, NOW + 6 * HOUR, &[other()]);
        assert!(r.stored.session.sources.is_empty());
        assert_eq!(log(&r), [(RemovalReason::OffBoard, true)]);
        let _ = std::fs::remove_dir_all(d);
    }

    /// A phone with a tile for "g", which is the program, and one for each of these.
    fn phone(name: &str, others: &[Game]) -> (Runtime, PathBuf) {
        let (mut r, d) = rt(&format!("old-{name}"));
        espn_on(&mut r);
        let on = Command::SetSlots {
            capacity: 4,
            unplayable: vec![],
        };
        assert!(r.command(NOW, on).ok);
        let all: Vec<Game> = std::iter::once(g(InProgress))
            .chain(others.iter().cloned())
            .collect();
        for (i, game) in all.iter().enumerate() {
            let title = format!("{} at {}", game.away.name, game.home.name);
            let url = format!("https://s{i}.example.org/a.m3u8");
            r.add_stream_url(NOW, &url, Some(title)).unwrap();
        }
        let on = |g: &Game| Game {
            status: InProgress,
            ..g.clone()
        };
        let snap = poll(&mut r, NOW, &all.iter().map(on).collect::<Vec<_>>());
        assert_eq!(shown(&snap).len(), all.len());
        assert!(r.command(NOW, Command::Feature { tile: 0 }).ok);
        (r, d)
    }

    fn shown(snap: &UiSnapshot) -> &[u8] {
        &snap.slots.as_ref().expect("the phone's screens").order
    }

    /// Tile 0 has no screen, no sound and is not the program.
    fn off(snap: &UiSnapshot) -> bool {
        !shown(snap).contains(&0) && snap.featured != Some(0) && snap.audio_tile != Some(0)
    }

    /// The report: "I'm unable to remove a tile, the message is that the tile is still leaving". It
    /// was the program, and nothing else was on the air to take that over.
    #[test]
    fn the_phone_removes_the_program_with_nothing_else_on() {
        let waits = football_named("late", "hlw", "Hollow Creek", "brm", "Bramble U");
        let late = Game {
            status: GameStatus::Delayed,
            ..waits
        };
        let (mut r, d) = phone("phone-removes", &[other(), late.clone()]);
        let over = Game {
            status: Final,
            ..other()
        };
        let board = [g(InProgress), over, late];
        let snap = poll(&mut r, NOW + MIN, &board);
        assert_eq!((snap.featured, snap.audio_tile), (Some(0), Some(0)));
        assert!(r.command(NOW + MIN, Command::RemoveSlot { tile: 0 }).ok);
        for s in 1..300 {
            let snap = r.tick(NOW + MIN + s * 1_000);
            assert!(off(&snap), "{s} s: {:?} {:?}", shown(&snap), snap.featured);
        }
        // The game's stream is gone as well (ez-088), and no other.
        assert!(r.stored.session.sources.get("src-1").is_none());
        assert_eq!(r.stored.session.sources.len(), 2);
        let _ = std::fs::remove_dir_all(d);
    }

    /// The cleanup closes the tile, before, while and after the user takes it off. None of them
    /// leaves something behind for the next game, which gets the same number.
    #[test]
    fn a_closed_tile_is_free_for_the_next_game_on_the_phone() {
        for removed_at in [None, Some(30), Some(59)] {
            let (mut r, d) = phone("phone-closes", &[other()]);
            let board = [g(Final), other()];
            poll(&mut r, NOW + MIN, &board);
            let at = NOW + 12 * MIN;
            let close = poll(&mut r, at, &board).tiles[0].closes_at;
            assert_eq!(close, Some(at + MIN), "the countdown");
            for s in 1..=60 {
                let now = at + s * 1_000;
                if removed_at == Some(s) {
                    let res = r.command(now, Command::RemoveSlot { tile: 0 });
                    assert!(res.ok, "{s} s: {:?}", res.message);
                }
                let snap = r.tick(now);
                if removed_at.is_some_and(|from| s >= from) {
                    assert!(off(&snap), "{s} s");
                }
            }
            let snap = r.tick(at + 61_000);
            assert!(off(&snap));
            assert_eq!(snap.tiles.iter().filter(|t| t.index == 0).count(), 0);
            let why = match removed_at {
                Some(_) => RemovalReason::ByUser,
                None => RemovalReason::Ended,
            };
            assert_eq!(log(&r), [(why, true)]);
            // It is gone. Asking again is answered, and holds nothing up.
            let res = r.command(at + 61_000, Command::RemoveSlot { tile: 0 });
            assert_eq!(res.message.as_deref(), Some("That game isn't on screen"));

            let next = football_named("next", "hlw", "Hollow Creek", "brm", "Bramble U");
            let board = [other(), next];
            let now = at + 62_000;
            let title = Some("Hollow Creek at Bramble U".into());
            r.add_stream_url(now, "https://n.example.org/a.m3u8", title)
                .unwrap();
            let snap = poll(&mut r, now, &board);
            let tile = snap.tiles.iter().find(|t| t.index == 0);
            assert_eq!(tile.unwrap().game_id.as_deref(), Some("next"));
            assert!(shown(&snap).contains(&0), "{removed_at:?}");
            assert!(r.command(now + 1_000, Command::Feature { tile: 0 }).ok);
            assert!(r.command(now + 2_000, Command::RemoveSlot { tile: 0 }).ok);
            assert!(off(&r.tick(now + 3_000)));
            let _ = std::fs::remove_dir_all(d);
        }
    }

    const APPS: [&str; 2] = ["desktop", "phone"];

    /// The app with these games on the board. On the phone its screens are on.
    fn app(name: &str, on: &str, board: &[Game]) -> (Runtime, PathBuf) {
        let (mut r, d) = rt(&format!("old-{name}-{on}"));
        espn_on(&mut r);
        screens(&mut r, NOW, on);
        poll(&mut r, NOW, board);
        (r, d)
    }

    fn screens(r: &mut Runtime, now: Millis, on: &str) {
        let capacity = if on == "phone" { 4 } else { 0 };
        let set = Command::SetSlots {
            capacity,
            unplayable: vec![],
        };
        assert!(r.command(now, set).ok);
    }

    /// Save a stream link and open it, as the user does.
    fn open_link(r: &mut Runtime, now: Millis, url: &str, title: &str) -> String {
        r.add_stream_url(now, url, Some(title.into())).unwrap();
        let id = r.stored.session.sources.sources.last().unwrap().id.clone();
        r.assign_saved(now, &id).unwrap();
        id
    }

    /// Remove on the tile this stream is on, as each app sends it.
    fn take_off(r: &mut Runtime, now: Millis, on: &str, id: &str) {
        let snap = r.tick(now);
        let here =
            |t: &&endzone_core::engine::TileView| t.source.as_ref().is_some_and(|s| s.id == id);
        let tile = snap.tiles.iter().find(here).expect("on a tile").index;
        if on == "phone" {
            let res = r.command(now, Command::RemoveSlot { tile });
            assert!(res.ok, "{res:?}");
        } else {
            r.remove_source(now, id).unwrap();
        }
    }

    /// The boards go on for `minutes`. No stream comes up, and no tile shows `game`.
    fn stays_away(r: &mut Runtime, from: Millis, minutes: u64, board: &[Game], game: &str) {
        for min in 0..=minutes {
            let snap = poll(r, from + min * MIN, board);
            assert_eq!(streams(&snap), 0, "{min}");
            let on = |t: &endzone_core::engine::TileView| t.game_id.as_deref() == Some(game);
            assert!(!snap.tiles.iter().any(on), "{min}");
        }
    }

    /// Spectra, on ez-087's open question: "yes also clear it from sources", and "same for desktop".
    #[test]
    fn a_tile_removed_on_the_desktop_leaves_sources_and_does_not_come_back() {
        removed_for_good("desktop");
    }

    #[test]
    fn a_tile_removed_on_the_phone_leaves_sources_and_does_not_come_back() {
        removed_for_good("phone");
    }

    fn removed_for_good(on: &str) {
        for add_on in [false, true] {
            let board = [g(InProgress), other()];
            let (mut r, d) = app("removed", on, &board);
            let url = "https://s.example.org/a.m3u8";
            let id = if add_on {
                add_on_tile(&mut r, NOW, &stream(url, "A"), TITLE, "", &[], false).unwrap();
                r.stored.session.sources.sources[0].id.clone()
            } else {
                open_link(&mut r, NOW, url, TITLE)
            };
            let snap = poll(&mut r, NOW, &board);
            let tile = snap.tiles.iter().find(|t| t.source.is_some()).unwrap();
            assert_eq!(tile.game_id.as_deref(), Some("g"));
            // Watch maps the tile by hand.
            let map = Command::MapTile {
                tile: tile.index,
                game_id: Some("g".into()),
            };
            assert!(r.command(NOW, map).ok);
            take_off(&mut r, NOW + MIN, on, &id);
            assert!(r.stored.session.sources.is_empty(), "{on}: at once");
            let snap = r.tick(NOW + MIN);
            assert_eq!((streams(&snap), snap.removals.len()), (0, 1));
            let line = &snap.removals[0];
            assert_eq!((line.name.as_str(), line.tile), (TITLE, Some(tile.index)));
            assert_eq!((line.at, line.opened_at), (NOW + MIN, Some(NOW)));
            assert_eq!(log(&r), [(RemovalReason::ByUser, true)]);

            // The phone brought it back after five minutes.
            stays_away(&mut r, NOW + MIN, 7, &board, "g");
            let later = NOW + 20 * MIN;
            let mut r = opened_again(&d, later);
            screens(&mut r, later, on);
            assert!(r.stored.session.sources.is_empty(), "{on}");
            assert_eq!(log(&r), [(RemovalReason::ByUser, true)]);
            stays_away(&mut r, later, 7, &board, "g");

            // The user can open it again, and then it stays.
            let again = NOW + 40 * MIN;
            open_link(&mut r, again, url, TITLE);
            let snap = poll(&mut r, again + 6 * MIN, &board);
            assert_eq!(streams(&snap), 1);
            assert!(r.stored.session.barred().is_empty());
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[test]
    fn channels_networks_playlists_add_ons_and_tuners_stay_when_their_tile_is_removed() {
        let shows = |id: &str, name: &str| {
            let (a, b) = (format!("{id}a"), format!("{id}b"));
            let (away, home) = (format!("Away {id}"), format!("Home {id}"));
            let mut g = football_named(id, &a, &away, &b, &home);
            g.broadcasts = vec![endzone_core::model::Broadcast { name: name.into() }];
            g
        };
        // Two games on the first channel. Without one, the other would open on it.
        let board = [
            shows("one", "Example Sports 1"),
            shows("two", "Example Sports 1"),
            shows("three", "Example Sports 3"),
            shows("four", "Example Sports 4"),
        ];
        let channel = |n: u8| endzone_core::sources::lineup::Channel {
            number: None,
            name: format!("Example Sports {n}"),
            url: format!("https://c{n}.example.org/a.m3u8"),
            hd: false,
            drm: false,
            group: None,
            headers: vec![],
        };
        for on in APPS {
            let (mut r, d) = app("channels", on, &board);
            let manifest = "https://addon.example.org/manifest.json";
            let list = &mut r.stored.session.sources;
            list.add_playlist("List", "", &[channel(1), channel(2)], 0)
                .unwrap();
            list.add_tuner("Tuner", "http://tuner.example.org", &[channel(3)])
                .unwrap();
            list.add_addon("Sample add-on", manifest).unwrap();
            r.sync_entries();
            let hint = Some("Example Sports 4".to_string());
            r.add_stream_url(NOW, "https://c4.example.org/a.m3u8", hint)
                .unwrap();
            let s = stream("https://n.example.org/a.m3u8", "N");
            add_on_tile(&mut r, NOW, &s, "Example Network", "", &[], true).unwrap();
            let saved = r.stored.session.sources.sources.to_vec();
            assert_eq!(saved.len(), 5);
            let mut opened: Vec<&str> = Vec::new();
            for src in saved.iter().filter(|s| !s.label.contains("Sports 2")) {
                r.assign_saved(NOW, &src.id).unwrap();
                opened.push(&src.id);
            }
            let mut now = NOW + 1_000;
            assert_eq!(streams(&poll(&mut r, now, &board)), 4, "{on}");
            for left in (0..4).rev() {
                take_off(&mut r, now, on, opened[left]);
                now += 10_000;
                // With the next boards as well, which is when a saved stream opens.
                assert_eq!(streams(&poll(&mut r, now, &board)), left, "{on}");
            }
            let kept = |r: &Runtime| {
                let list = &r.stored.session.sources;
                let names: Vec<_> = list.entries.iter().map(|e| e.name.clone()).collect();
                assert_eq!(names.len(), 4, "{on}: {names:?}");
                assert_eq!(list.sources.to_vec(), saved, "{on}");
                assert_eq!(r.addon_manifest_urls(), [manifest]);
                let all = vec![(RemovalReason::ByUser, false); 4];
                assert_eq!(log(r), all, "{on}");
            };
            kept(&r);
            stays_away(&mut r, now, 7, &board, "one");
            kept(&r);
            let later = NOW + HOUR;
            let mut r = opened_again(&d, later);
            screens(&mut r, later, on);
            stays_away(&mut r, later, 7, &board, "one");
            kept(&r);
            // Opened again, each one plays.
            let again = NOW + 2 * HOUR;
            r.assign_saved(again, &saved[0].id).unwrap();
            assert_eq!(streams(&poll(&mut r, again + 6 * MIN, &board)), 1, "{on}");
            assert_eq!(r.stored.session.sources.taken_off.len(), 3);
            let _ = std::fs::remove_dir_all(d);
        }
    }

    /// Only the stream on the tile goes. Another one the user saved is theirs, and waits.
    #[test]
    fn another_saved_stream_of_a_removed_game_stays_and_does_not_open() {
        for on in APPS {
            let board = [g(InProgress), other()];
            let (mut r, d) = app("second", on, &board);
            let id = open_link(&mut r, NOW, "https://a.example.org/a.m3u8", TITLE);
            let second = "https://b.example.org/b.m3u8";
            r.add_stream_url(NOW, second, Some(TITLE.into())).unwrap();
            poll(&mut r, NOW + 1_000, &board);
            take_off(&mut r, NOW + MIN, on, &id);
            stays_away(&mut r, NOW + MIN, 7, &board, "g");
            assert_eq!(r.stored.session.sources.len(), 1, "{on}");
            // It leaves with the game.
            poll(&mut r, NOW + HOUR, &[g(Final), other()]);
            assert!(empty(&r), "{on}");
            let _ = std::fs::remove_dir_all(d);
        }
    }

    /// The cleanup keeps the stream of a game that has not started. The user who removes one means it.
    #[test]
    fn a_removed_game_that_has_not_started_does_not_open_when_it_does() {
        for on in APPS {
            let soon = [g(GameStatus::Scheduled), other()];
            let (mut r, d) = app("soon", on, &soon);
            let id = open_link(&mut r, NOW, "https://s.example.org/a.m3u8", TITLE);
            poll(&mut r, NOW + 1_000, &soon);
            take_off(&mut r, NOW + MIN, on, &id);
            assert!(empty(&r), "{on}");
            stays_away(&mut r, NOW + 2 * MIN, 8, &[g(InProgress), other()], "g");
            let _ = std::fs::remove_dir_all(d);
        }
    }
}
