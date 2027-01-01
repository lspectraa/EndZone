//! When streams were opened, and which of them have outlived their game (ez-087).
//!
//! Each stream has one record of when it was opened and what for. Its tile and its place in Sources
//! share it, so the two cannot disagree, and it is saved with them. A stream is old when its game is
//! over, or when it has been open for [`MAX_OPEN_MS`]. ADR-019, see docs/adrs/019-old-games.md.

use crate::data::slate::Slate;
use crate::model::{Game, GameId, GameStatus, Millis, Source, Tile};
use crate::session::Session;
use crate::sources::entries::PLAYLIST_ORIGIN;
use crate::sources::match_book::MatchBook;
use crate::sources::matching;
use serde::{Deserialize, Serialize};
use std::cell::OnceCell;
use std::collections::{BTreeSet, HashSet};

/// How long a game may stay on the multiview. This is the only place the limit is set.
pub const MAX_OPEN_MS: Millis = 12 * 60 * 60 * 1000;

/// How many removals are remembered. The newest stay.
pub const REMOVALS_KEPT: usize = 64;

/// When a stream was opened, and what for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub at: Millis,
    /// The last game it showed. It stays when the game leaves the board, which is how a stream
    /// left over from yesterday is still known to be that game's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub game_id: Option<GameId>,
    /// The board has that game as over, and how.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub over: Option<RemovalReason>,
}

impl Opened {
    fn new(at: Millis) -> Self {
        Self {
            at,
            game_id: None,
            over: None,
        }
    }

    pub fn too_long(&self, now: Millis) -> bool {
        now.saturating_sub(self.at) >= MAX_OPEN_MS
    }
}

/// Why a game was taken off the multiview or out of Sources.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RemovalReason {
    Ended,
    /// Postponed, suspended, abandoned or cancelled.
    CalledOff,
    /// It was open for [`MAX_OPEN_MS`].
    OpenTooLong,
    /// A saved add-on stream that names no game on the board any more.
    OffBoard,
    /// The user removed the tile, on the desktop or the phone (ez-088).
    ByUser,
}

impl RemovalReason {
    /// For a game that is over. None while it is not.
    pub fn over(status: GameStatus) -> Option<Self> {
        match status {
            GameStatus::Postponed => Some(Self::CalledOff),
            _ => status.is_over().then_some(Self::Ended),
        }
    }
}

/// One line of the removal log (Settings › Diagnostics).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Removal {
    pub at: Millis,
    /// The tile it was on. None for a stream that was only in Sources.
    pub tile: Option<u8>,
    /// The game, or the stream's own title when the game is not known.
    pub name: String,
    pub reason: RemovalReason,
    pub opened_at: Option<Millis>,
    /// It left Sources too. A channel or a playlist stays.
    pub source_removed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub game_id: Option<GameId>,
    /// This game does not open by itself. Opening it by hand clears this.
    #[serde(default)]
    pub barred: bool,
}

/// A channel of a playlist or a tuner. The list belongs to its provider.
fn from_a_list(src: &Source) -> bool {
    matches!(src.origin.as_str(), "Local tuner" | PLAYLIST_ORIGIN)
}

/// What the log calls a stream whose game is not known. Never its address.
fn title_of(src: &Source) -> String {
    src.broadcast_hint
        .as_deref()
        .into_iter()
        .chain([src.match_text.as_str()])
        .chain(src.label.split(" · ").take(1))
        .map(str::trim)
        .find(|t| !t.is_empty())
        .unwrap_or_default()
        .to_string()
}

impl Session {
    /// Give everything in a file from before this record existed a time: now. An old stream then
    /// has its full time from the upgrade, and nothing is removed for being unknown.
    pub fn stamp_loaded(&mut self, now: Millis) -> bool {
        let unknown: Vec<String> = self
            .sources
            .entries
            .iter()
            .filter(|e| e.added_at.is_none())
            .flat_map(|e| &e.channels)
            .filter(|id| !self.sources.opened.contains_key(*id))
            .filter(|id| {
                let link = self.sources.get(id).is_some_and(|s| !from_a_list(s));
                link || self.watched.contains(*id)
            })
            .cloned()
            .collect();
        for id in unknown {
            self.sources.opened.insert(id, Opened::new(now));
        }
        self.stamp_open(now)
    }

    /// Note the time for each source that was just added and each stream that was just opened. A
    /// time ahead of the clock (the clock was set back) becomes now. True when one was noted.
    pub fn stamp_open(&mut self, now: Millis) -> bool {
        let mut changed = false;
        for e in &mut self.sources.entries {
            if e.added_at.is_none_or(|at| at > now) {
                e.added_at = Some(now);
                changed = true;
            }
        }
        for id in self.tiles.iter().filter_map(|t| t.source_id.as_ref()) {
            changed |= self.sources.taken_off.remove(id);
            if !self.sources.opened.contains_key(id) {
                self.sources.opened.insert(id.clone(), Opened::new(now));
                changed = true;
            }
        }
        for o in self.sources.opened.values_mut().filter(|o| o.at > now) {
            o.at = now;
            changed = true;
        }
        changed
    }

    pub fn opened(&self, t: &Tile) -> Option<&Opened> {
        self.sources.opened.get(t.source_id.as_deref()?)
    }

    /// Put each tile back on the game it was last on, so the match that follows can tell a game
    /// that just ended from a stream that never had one. A network is a channel between games.
    pub fn recall_games(&self, tiles: &mut [Tile]) {
        for t in tiles.iter_mut().filter(|t| t.game_id.is_none()) {
            let Some(id) = self.opened(t).and_then(|o| o.game_id.clone()) else {
                continue;
            };
            let src = t.source_id.as_deref().and_then(|s| self.sources.get(s));
            if src.is_some_and(|s| !matching::is_channel_source(s)) {
                t.game_id = Some(id);
                t.matched_by = Some("schedule".into());
            }
        }
    }

    /// Note which game each tile is on and which of the noted games are over. `tiles` are the
    /// engine's. True when something to save changed.
    pub fn note_games(&mut self, now: Millis, tiles: &[Tile], slate: &Slate) -> bool {
        let mut changed = false;
        for t in tiles {
            let Some(src) = t.source_id.as_deref().and_then(|id| self.sources.get(id)) else {
                continue;
            };
            let own = matching::source_names_matchup(src);
            let Some(o) = self.sources.opened.get_mut(&src.id.clone()) else {
                continue;
            };
            if t.game_id.is_none() && !t.linear || o.game_id == t.game_id {
                continue;
            }
            // A channel has begun another game. A stream that is one game's own was opened for it.
            if t.game_id.is_some() && !own {
                o.at = now;
            }
            o.game_id.clone_from(&t.game_id);
            o.over = None;
            changed = true;
        }
        for o in self.sources.opened.values_mut() {
            let game = o.game_id.as_deref().and_then(|id| slate.game(id));
            if let Some(over) = game.map(|g| RemovalReason::over(g.status)) {
                changed |= o.over != over;
                o.over = over;
            }
        }
        changed | self.unbar_reopened()
    }

    /// A removed game that is on a tile opened since then was opened again by the user.
    fn unbar_reopened(&mut self) -> bool {
        if !self.removals.iter().any(|r| r.barred) {
            return false;
        }
        let open: Vec<&Opened> = self.tiles.iter().filter_map(|t| self.opened(t)).collect();
        let back: Vec<usize> = (self.removals.iter().enumerate())
            .filter(|(_, r)| r.barred)
            .filter(|(_, r)| open.iter().any(|o| o.game_id == r.game_id && o.at >= r.at))
            .map(|(at, _)| at)
            .collect();
        for at in &back {
            self.removals[*at].barred = false;
        }
        !back.is_empty()
    }

    /// Games that were removed and not opened by hand since. They do not open by themselves.
    pub fn barred(&self) -> HashSet<&str> {
        let barred = self.removals.iter().filter(|r| r.barred);
        barred.filter_map(|r| r.game_id.as_deref()).collect()
    }

    /// The games a tile with no stream may be filled with: not one that was taken off as old.
    pub fn without_barred<'a>(&self, games: &[&'a Game]) -> Vec<&'a Game> {
        let barred = self.barred();
        let free = |g: &&Game| g.status.is_over() || !barred.contains(g.id.as_str());
        games.iter().copied().filter(free).collect()
    }

    /// Tiles that have been open for [`MAX_OPEN_MS`]. `game_on` is the game a tile shows now. A
    /// network, or a channel that has shown no game, is not an old game.
    pub fn open_too_long(&self, now: Millis, game_on: impl Fn(u8) -> bool) -> Vec<u8> {
        let old = |t: &&Tile| {
            let Some(o) = self.opened(t).filter(|o| o.too_long(now)) else {
                return false;
            };
            let src = t.source_id.as_deref().and_then(|id| self.sources.get(id));
            let channel = src.is_some_and(|s| {
                matching::is_channel_source(s) || (from_a_list(s) && o.game_id.is_none())
            });
            !channel || game_on(t.index)
        };
        self.tiles.iter().filter(old).map(|t| t.index).collect()
    }

    /// Tiles whose game was over when the app was closed, and how. Not the ones the user kept.
    pub fn ended_before(&self) -> Vec<(u8, RemovalReason)> {
        let over = |t: &Tile| Some((t.index, self.opened(t)?.over?));
        let left = self.tiles.iter().filter(|t| !self.kept.contains(&t.index));
        left.filter_map(over).collect()
    }

    /// "Keep watching" was for the game a tile was on. `tiles` are about to go to the engine.
    pub fn drop_moved_keeps(&mut self, tiles: &[Tile]) {
        for t in tiles.iter().filter(|t| t.game_id.is_some()) {
            let was = self.opened(t).and_then(|o| o.game_id.as_ref());
            if was.is_some() && was != t.game_id.as_ref() {
                self.kept.remove(&t.index);
            }
        }
    }

    /// Free a tile whose game is old or that the user removed, and take the stream out of Sources
    /// when it is that game's. A channel stays in Sources. So does an old stream of a game that has
    /// not started; the user who removes one does not want that game.
    pub fn retire(
        &mut self,
        index: u8,
        now: Millis,
        reason: RemovalReason,
        game: Option<&Game>,
    ) -> Option<&Removal> {
        let t = self.tiles.iter_mut().find(|t| t.index == index)?;
        let src = self.sources.get(t.source_id.as_deref()?)?.clone();
        t.game_id = None;
        t.matched_by = None;
        self.assign(index, None).ok()?;
        self.kept.remove(&index);
        self.watched.remove(&src.id);
        let opened = self.sources.opened.remove(&src.id);
        let by_user = reason == RemovalReason::ByUser;
        let waiting = !by_user && game.is_some_and(|g| g.status == GameStatus::Scheduled);
        let goes = !waiting && matching::goes_with_game(&src, game);
        if goes {
            self.remove_source(&src.id);
        } else if by_user {
            // Else it opens again at once for another game it can show.
            self.sources.taken_off.insert(src.id.clone());
        }
        let game_id = game
            .map(|g| g.id.clone())
            .or_else(|| opened.as_ref()?.game_id.clone());
        if let Some(id) = game_id.as_ref().filter(|_| !waiting) {
            self.sources.pins.remove(id);
        }
        self.log_removal(Removal {
            at: now,
            tile: Some(index),
            name: game.map_or_else(|| title_of(&src), Game::title),
            reason,
            opened_at: opened.map(|o| o.at),
            source_removed: goes,
            barred: !waiting && game_id.is_some(),
            game_id,
        });
        self.removals.last()
    }

    /// Take a stream that is on no tile out of Sources.
    pub fn retire_source(
        &mut self,
        id: &str,
        now: Millis,
        reason: RemovalReason,
        game: Option<&Game>,
    ) -> bool {
        let Some(src) = self.sources.get(id).cloned() else {
            return false;
        };
        let opened = self.sources.opened.get(id).cloned();
        self.watched.remove(id);
        self.remove_source(id);
        self.log_removal(Removal {
            at: now,
            tile: None,
            name: game.map_or_else(|| title_of(&src), Game::title),
            reason,
            opened_at: opened.as_ref().map(|o| o.at),
            source_removed: true,
            game_id: game.map(|g| g.id.clone()).or_else(|| opened?.game_id),
            barred: false,
        });
        true
    }

    fn log_removal(&mut self, r: Removal) {
        // One bar a game is enough, and the newest says when.
        for old in self.removals.iter_mut().filter(|_| r.barred) {
            old.barred &= old.game_id != r.game_id;
        }
        self.removals.push(r);
        let extra = self.removals.len().saturating_sub(REMOVALS_KEPT);
        self.removals.drain(..extra);
    }

    /// Put a saved stream on a tile without the user asking: its game is on. A stream that was
    /// taken off for a break comes back with the time it was opened.
    pub fn place_again(
        &mut self,
        slot: Option<u8>,
        source_id: &str,
        game_id: &str,
    ) -> Result<(), crate::session::SessionError> {
        let was = self.sources.opened.get(source_id).cloned();
        match slot {
            Some(index) => self.assign(index, Some(source_id))?,
            None => _ = self.assign_next(source_id)?,
        }
        if let Some(was) = was.filter(|o| o.game_id.as_deref() == Some(game_id)) {
            self.sources.opened.insert(source_id.to_string(), was);
        }
        Ok(())
    }

    /// Look through the saved streams for old ones. Returns those on no tile that have outlived
    /// their game, with the game when it is on the board. A stream that names a game still to come
    /// or still on is never old. One on a tile is matched to its ended game here when nothing was
    /// noted for it, as after an upgrade, and then closes like any other final.
    ///
    /// `book` has to be in step with the sources and `slate`.
    pub fn old_sources(
        &mut self,
        now: Millis,
        slate: &Slate,
        book: &MatchBook,
    ) -> Vec<(String, RemovalReason, Option<GameId>)> {
        let games: Vec<&Game> = slate.games().collect();
        let names = OnceCell::new();
        let named_for = |s: &Source, g: &Game| {
            let board = || matching::Slate::new(games.iter().copied());
            names.get_or_init(board).names(s, g)
        };
        let on_tile: BTreeSet<&str> = self
            .tiles
            .iter()
            .filter_map(|t| t.source_id.as_deref())
            .collect();
        let barred = self.barred();
        let mut old = Vec::new();
        let mut noted: Vec<(String, Opened)> = Vec::new();
        for (at, s) in self.sources.sources.iter().enumerate() {
            let opened = self.sources.opened.get(&s.id);
            let listed = from_a_list(s);
            if matching::is_channel_source(s) || (listed && opened.is_none()) {
                continue;
            }
            let here = on_tile.contains(s.id.as_str());
            let known = opened.and_then(|o| o.game_id.as_ref());
            // A game that was over before the stream was added is not what it was added for.
            let since = || match opened {
                Some(o) => o.at,
                None => {
                    let entry = self.sources.entry_of(&s.id);
                    entry.and_then(|e| e.added_at).unwrap_or(now)
                }
            };
            let best = book.best_at(at, s, &games, |_, g| {
                if g.status.is_over() {
                    return match known {
                        Some(id) => g.id == *id,
                        None => slate.over_since(&g.id).is_some_and(|end| end >= since()),
                    };
                }
                !barred.contains(g.id.as_str())
            });
            let note = |g: &Game, at: Millis| Opened {
                at,
                game_id: Some(g.id.clone()),
                over: RemovalReason::over(g.status),
            };
            let over = best.and_then(|g| RemovalReason::over(g.status));
            let reason = match (best, over) {
                (Some(g), Some(over)) if known.is_some() || named_for(s, g) => {
                    if here && known.is_none() {
                        noted.push((s.id.clone(), note(g, since())));
                    }
                    over
                }
                (Some(g), None) if named_for(s, g) => {
                    // Its game has started, so its time starts too.
                    let on = g.status != GameStatus::Scheduled;
                    if on && !here && !listed && known != Some(&g.id) {
                        noted.push((s.id.clone(), note(g, now)));
                    }
                    continue;
                }
                _ => match opened {
                    Some(Opened {
                        over: Some(over), ..
                    }) => *over,
                    Some(o) if o.too_long(now) => RemovalReason::OpenTooLong,
                    _ => continue,
                },
            };
            let ended = best.filter(|g| g.status.is_over());
            if !here && matching::goes_with_game(s, ended) {
                old.push((s.id.clone(), reason, ended.map(|g| g.id.clone())));
            }
        }
        self.sources.opened.extend(noted);
        old
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::test_support::{game, team};
    use crate::sources::addon::AcceptedStream;
    use crate::sources::lineup::Channel;
    use crate::{model::SourceKind, session::auto_map_with};

    const T0: Millis = 1_794_679_200_000;
    const HOUR: Millis = 3_600_000;

    fn named(id: &str, away: (&str, &str), home: (&str, &str), status: GameStatus) -> Game {
        Game {
            away: team(away.0, away.1),
            home: team(home.0, home.1),
            status,
            ..game(id)
        }
    }

    fn cwt(status: GameStatus) -> Game {
        let (away, home) = (("CWT", "Coldwater Tech"), ("IWS", "Ironwood State"));
        named("cwt", away, home, status)
    }

    fn brm(status: GameStatus) -> Game {
        let (away, home) = (("HLW", "Hollow Creek"), ("BRM", "Bramble"));
        named("brm", away, home, status)
    }

    fn link(s: &mut Session, hint: &str) -> String {
        let n = s.sources.len();
        let url = format!("https://s{n}.example.org/live.m3u8");
        s.sources.add_stream_link("", &url, hint, &[]).unwrap();
        s.sources.sources.last().unwrap().id.clone()
    }

    fn add_on(s: &mut Session, title: &str, linear: bool) -> String {
        let stream = AcceptedStream {
            label: String::new(),
            match_text: title.into(),
            kind: SourceKind::StreamUrl {
                url: format!("https://addon.example.org/{}.m3u8", s.sources.len()),
                headers: vec![],
            },
            not_web_ready: false,
            handled_as: String::new(),
        };
        let id = s.sources.add_addon_stream(&stream, title).unwrap();
        let id = id.id.clone();
        s.sources.set_linear(&id, linear);
        s.sources.ensure_entries(&[]);
        id
    }

    fn playlist(s: &mut Session, name: &str) -> String {
        let c = Channel {
            number: None,
            name: name.into(),
            url: format!("https://list.example.org/{}.m3u8", s.sources.len()),
            hd: false,
            drm: false,
            group: None,
            headers: vec![],
        };
        s.sources.add_playlist("List", "", &[c], 0).unwrap();
        s.sources.sources.last().unwrap().id.clone()
    }

    fn board(slate: &mut Slate, now: Millis, games: &[Game]) {
        slate.apply_scoreboard(now, games.to_vec());
    }

    /// What the shell does for the tiles on every pass over the board.
    fn pass(s: &mut Session, now: Millis, slate: &Slate) -> Vec<Tile> {
        let mut tiles = s.engine_tiles(true);
        s.recall_games(&mut tiles);
        let games: Vec<&Game> = slate.games().collect();
        let mut book = MatchBook::default();
        book.sync(&s.sources.sources, &games);
        let find: matching::FindGame = &|s, keep| book.best(s, &games, keep);
        auto_map_with(&mut tiles, &s.sources.sources, &games, find);
        s.drop_moved_keeps(&tiles);
        s.stamp_open(now);
        s.note_games(now, &tiles, slate);
        tiles
    }

    fn sweep(s: &mut Session, now: Millis, slate: &Slate) -> Vec<(String, RemovalReason)> {
        let games: Vec<&Game> = slate.games().collect();
        let mut book = MatchBook::default();
        book.sync(&s.sources.sources, &games);
        let old = s.old_sources(now, slate, &book);
        old.into_iter().map(|(id, why, _)| (id, why)).collect()
    }

    fn opened_at(s: &Session, id: &str) -> Option<Millis> {
        s.sources.opened.get(id).map(|o| o.at)
    }

    #[test]
    fn a_tile_is_old_after_exactly_twelve_hours() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        let tile = s.assign_next(&id).unwrap();
        assert!(s.stamp_open(T0));
        assert!(!s.stamp_open(T0 + 1), "the first time stands");
        assert_eq!(opened_at(&s, &id), Some(T0));
        assert!(s.open_too_long(T0 + 12 * HOUR - 1, |_| true).is_empty());
        assert_eq!(s.open_too_long(T0 + 12 * HOUR, |_| true), vec![tile]);
        // The saved file brings the time back, and the clock kept running.
        let text = serde_json::to_string(&s).unwrap();
        let back: Session = serde_json::from_str(&text).unwrap();
        assert_eq!(back, s);
        assert_eq!(back.open_too_long(T0 + 12 * HOUR, |_| false), vec![tile]);
    }

    #[test]
    fn a_clock_that_was_set_back_does_not_keep_a_tile_for_longer() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.assign_next(&id).unwrap();
        s.stamp_open(T0 + 40 * 24 * HOUR);
        assert!(s.stamp_open(T0));
        assert_eq!(opened_at(&s, &id), Some(T0));
        assert_eq!(s.sources.entries[0].added_at, Some(T0));
    }

    #[test]
    fn an_older_save_gets_its_times_at_the_upgrade() {
        let mut s = Session::default();
        let on_tile = link(&mut s, "Coldwater Tech at Ironwood State");
        let idle = link(&mut s, "Hollow Creek at Bramble");
        let watched = playlist(&mut s, "Example Sports 1");
        let listed = playlist(&mut s, "Example Sports 2");
        s.assign_next(&on_tile).unwrap();
        s.watched.insert(watched.clone());
        // The file as the version before wrote it: none of the new fields.
        let mut file = serde_json::to_value(&s).unwrap();
        let sources = file["sources"].as_object_mut().unwrap();
        assert!(sources.remove("opened").is_some());
        for e in sources["entries"].as_array_mut().unwrap() {
            assert!(e.as_object_mut().unwrap().remove("addedAt").is_some());
        }
        assert!(file.as_object_mut().unwrap().remove("removals").is_some());

        let mut s: Session = serde_json::from_value(file).unwrap();
        s.sanitize();
        assert!(s.stamp_loaded(T0));
        for id in [&on_tile, &idle, &watched] {
            assert_eq!(opened_at(&s, id), Some(T0), "{id}");
        }
        assert_eq!(opened_at(&s, &listed), None, "never opened");
        assert!(s.sources.entries.iter().all(|e| e.added_at == Some(T0)));
        // Nothing goes at the upgrade, and the tile goes twelve hours later.
        assert!(s.open_too_long(T0, |_| false).is_empty());
        assert!(s.ended_before().is_empty());
        assert_eq!(s.open_too_long(T0 + 12 * HOUR, |_| false), vec![0]);
        // The next start finds the times there and leaves them.
        assert!(!s.stamp_loaded(T0 + HOUR));
        assert_eq!(opened_at(&s, &idle), Some(T0));
    }

    #[test]
    fn a_stream_keeps_its_game_when_the_game_ends() {
        let mut s = Session::default();
        let link = link(&mut s, "Coldwater Tech at Ironwood State");
        let add_on = add_on(&mut s, "Hollow Creek at Bramble", false);
        s.assign_next(&link).unwrap();
        s.assign_next(&add_on).unwrap();
        let mut slate = Slate::new();
        let on = [cwt(GameStatus::InProgress), brm(GameStatus::InProgress)];
        board(&mut slate, T0, &on);
        pass(&mut s, T0, &slate);
        board(
            &mut slate,
            T0 + 1,
            &[cwt(GameStatus::Final), brm(GameStatus::Postponed)],
        );
        let tiles = pass(&mut s, T0 + 1, &slate);
        let games: Vec<_> = tiles.iter().map(|t| t.game_id.as_deref()).collect();
        assert_eq!(games, [Some("cwt"), Some("brm")]);
        let left = [(0, RemovalReason::Ended), (1, RemovalReason::CalledOff)];
        assert_eq!(s.ended_before(), left);
        s.kept.insert(0);
        assert_eq!(s.ended_before(), left[1..], "the user kept the first");
        // A wrong final on one board is taken back by the next.
        board(&mut slate, T0 + 2, &[cwt(GameStatus::InProgress)]);
        pass(&mut s, T0 + 2, &slate);
        assert_eq!(s.ended_before(), left[1..]);
    }

    #[test]
    fn an_ended_game_lets_a_channel_move_on_but_not_to_a_near_miss() {
        let mut first = cwt(GameStatus::Final);
        let mut next = brm(GameStatus::Scheduled);
        for g in [&mut first, &mut next] {
            g.broadcasts = vec![crate::model::Broadcast {
                name: "Example Sports 1".into(),
            }];
        }
        // The same school in another sport. One name in common is not this stream's game.
        let (away, home) = (("CWT", "Coldwater Tech"), ("LKS", "Lakeshire"));
        let near = named("near", away, home, GameStatus::InProgress);
        let on = |hint: &str| {
            let mut s = Session::default();
            let id = link(&mut s, hint);
            s.assign_next(&id).unwrap();
            let mut slate = Slate::new();
            let open = Game {
                status: GameStatus::InProgress,
                ..first.clone()
            };
            board(&mut slate, T0, &[open]);
            let before = pass(&mut s, T0, &slate);
            assert_eq!(before[0].game_id.as_deref(), Some("cwt"), "{hint}");
            s.kept.insert(0);
            board(
                &mut slate,
                T0 + HOUR,
                &[first.clone(), near.clone(), next.clone()],
            );
            let after = pass(&mut s, T0 + HOUR, &slate);
            (after[0].game_id.clone().unwrap(), s, id)
        };
        let (game, s, id) = on("Coldwater Tech at Ironwood State");
        assert_eq!((game.as_str(), opened_at(&s, &id)), ("cwt", Some(T0)));
        assert!(s.kept.contains(&0));
        // The channel's time starts again with its next game, and "Keep watching" is over.
        let (game, s, id) = on("Example Sports 1");
        assert_eq!(
            (game.as_str(), opened_at(&s, &id)),
            ("brm", Some(T0 + HOUR))
        );
        assert!(s.kept.is_empty());
    }

    #[test]
    fn a_network_between_games_is_not_an_old_game() {
        let mut s = Session::default();
        let network = add_on(&mut s, "Example Network", true);
        let listed = playlist(&mut s, "Example Sports 9");
        s.assign_next(&network).unwrap();
        s.assign_next(&listed).unwrap();
        s.stamp_open(T0);
        let later = T0 + 30 * HOUR;
        assert!(s.open_too_long(later, |_| false).is_empty());
        // One that has had the same game on for twelve hours is.
        assert_eq!(s.open_too_long(later, |_| true), vec![0, 1]);
    }

    #[test]
    fn only_the_games_own_stream_leaves_sources_with_it() {
        let mut s = Session::default();
        let ids = [
            link(&mut s, "Coldwater Tech at Ironwood State"),
            link(&mut s, "Example Sports 1"),
            link(&mut s, "Coldwater Tech at Lakeshire"),
            add_on(&mut s, "Example Event 5", false),
            add_on(&mut s, "Example Network", true),
            playlist(&mut s, "Coldwater Tech vs Ironwood State"),
            playlist(&mut s, "Example Sports 2"),
        ];
        for id in &ids {
            s.assign_next(id).unwrap();
        }
        s.stamp_open(T0);
        s.sources.pins.insert("cwt".into(), ids[1].clone());
        let over = cwt(GameStatus::Final);
        for tile in 0..ids.len() as u8 {
            let r = s
                .retire(tile, T0 + HOUR, RemovalReason::Ended, Some(&over))
                .unwrap();
            assert_eq!((r.tile, r.opened_at), (Some(tile), Some(T0)));
            assert_eq!(r.name, "Coldwater Tech at Ironwood State");
        }
        let left: Vec<&str> = s.sources.sources.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(left, [&ids[1], &ids[2], &ids[4], &ids[6]]);
        assert!(!s.has_streams() && s.sources.opened.is_empty() && s.sources.pins.is_empty());
        let gone: Vec<bool> = s.removals.iter().map(|r| r.source_removed).collect();
        assert_eq!(gone, [true, false, false, true, false, true, false]);
        assert_eq!(s.barred(), ["cwt"].into());
        assert_eq!(s.removals.iter().filter(|r| r.barred).count(), 1);
    }

    #[test]
    fn a_tile_the_user_removes_takes_the_games_own_stream_and_holds_a_channel_back() {
        let mut s = Session::default();
        let ids = [
            link(&mut s, "Coldwater Tech at Ironwood State"),
            add_on(&mut s, "Example Event 5", false),
            link(&mut s, "Example Sports 1"),
            add_on(&mut s, "Example Network", true),
            playlist(&mut s, "Example Sports 2"),
        ];
        for id in &ids {
            s.assign_next(id).unwrap();
        }
        s.stamp_open(T0);
        // Not started, and still it goes: this one the user removed.
        let soon = cwt(GameStatus::Scheduled);
        for tile in 0..ids.len() as u8 {
            s.retire(tile, T0 + HOUR, RemovalReason::ByUser, Some(&soon))
                .unwrap();
        }
        let gone: Vec<bool> = s.removals.iter().map(|r| r.source_removed).collect();
        assert_eq!(gone, [true, true, false, false, false]);
        assert_eq!(s.barred(), ["cwt"].into());
        let held = ids[2..].iter().cloned().collect();
        assert_eq!(s.sources.taken_off, held);
        let text = serde_json::to_string(&s).unwrap();
        assert!(text.contains(r#""reason":"by_user""#), "{text}");
        let mut s: Session = serde_json::from_str(&text).unwrap();
        s.sanitize();
        assert_eq!(s.sources.taken_off, held, "also after a restart");
        // Opened by hand, it is free again. Out of Sources, nothing is left of it.
        s.assign_next(&ids[2]).unwrap();
        assert!(s.stamp_open(T0 + 2 * HOUR));
        s.remove_source(&ids[3]);
        assert_eq!(s.sources.taken_off, [ids[4].clone()].into());
    }

    #[test]
    fn a_game_that_has_not_started_leaves_the_tile_and_waits_in_sources() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.assign_next(&id).unwrap();
        s.stamp_open(T0);
        let soon = cwt(GameStatus::Scheduled);
        let why = RemovalReason::OpenTooLong;
        let r = s.retire(0, T0 + 12 * HOUR, why, Some(&soon)).unwrap();
        assert!(!r.source_removed && !r.barred);
        assert!(!s.has_streams() && s.barred().is_empty());
        // It opens when the game starts, with a new time.
        s.place_again(None, &id, "cwt").unwrap();
        s.stamp_open(T0 + 13 * HOUR);
        assert_eq!(opened_at(&s, &id), Some(T0 + 13 * HOUR));
    }

    #[test]
    fn coming_back_from_a_break_keeps_the_time_and_opening_by_hand_does_not() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.assign_next(&id).unwrap();
        let mut slate = Slate::new();
        board(&mut slate, T0, &[cwt(GameStatus::InProgress)]);
        pass(&mut s, T0, &slate);
        s.assign(0, None).unwrap();
        s.place_again(None, &id, "cwt").unwrap();
        pass(&mut s, T0 + 2 * HOUR, &slate);
        assert_eq!(opened_at(&s, &id), Some(T0));
        // Another stream of the same game takes its place: the game is still open since then.
        let other = link(&mut s, "Coldwater Tech at Ironwood State");
        s.swap_source(0, &other).unwrap();
        pass(&mut s, T0 + 3 * HOUR, &slate);
        assert_eq!(opened_at(&s, &other), Some(T0));
        // Put on the tile by hand, it was opened now.
        s.assign(0, Some(&id)).unwrap();
        pass(&mut s, T0 + 4 * HOUR, &slate);
        assert_eq!(opened_at(&s, &id), Some(T0 + 4 * HOUR));
        // Choosing the stream that is already there is not opening it.
        s.assign(0, Some(&id)).unwrap();
        pass(&mut s, T0 + 5 * HOUR, &slate);
        assert_eq!(opened_at(&s, &id), Some(T0 + 4 * HOUR));
    }

    #[test]
    fn a_removed_game_opens_again_only_by_hand() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.assign_next(&id).unwrap();
        let mut slate = Slate::new();
        // The board never ends this game.
        board(&mut slate, T0, &[cwt(GameStatus::InProgress)]);
        pass(&mut s, T0, &slate);
        let now = T0 + 12 * HOUR;
        s.retire(0, now, RemovalReason::OpenTooLong, slate.game("cwt"));
        assert_eq!(s.barred(), ["cwt"].into());
        let back: Session = serde_json::from_value(serde_json::to_value(&s).unwrap()).unwrap();
        assert_eq!(back.barred(), ["cwt"].into(), "also after a restart");
        // The user opens it again with another stream.
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        assert!(sweep(&mut s, now + 1, &slate).is_empty(), "just added");
        s.assign_next(&id).unwrap();
        pass(&mut s, now + 1, &slate);
        assert!(s.barred().is_empty());
        assert_eq!(s.removals.len(), 1, "the log keeps its line");
    }

    #[test]
    fn saved_streams_go_when_their_game_ends() {
        let mut s = Session::default();
        let mine = link(&mut s, "Coldwater Tech at Ironwood State");
        let next_week = link(&mut s, "Coldwater Tech at Lakeshire");
        let other = link(&mut s, "Hollow Creek at Bramble");
        let channel = link(&mut s, "Example Sports 1");
        let listed = playlist(&mut s, "Coldwater Tech vs Ironwood State");
        s.stamp_open(T0);
        let mut slate = Slate::new();
        board(
            &mut slate,
            T0,
            &[cwt(GameStatus::Scheduled), brm(GameStatus::Scheduled)],
        );
        assert!(sweep(&mut s, T0 + 20 * HOUR, &slate).is_empty(), "to come");
        assert_eq!(opened_at(&s, &mine), None);
        // Its time starts when the game does.
        board(
            &mut slate,
            T0 + 21 * HOUR,
            &[cwt(GameStatus::InProgress), brm(GameStatus::Postponed)],
        );
        let off = sweep(&mut s, T0 + 21 * HOUR, &slate);
        assert_eq!(off, [(other, RemovalReason::CalledOff)]);
        assert_eq!(opened_at(&s, &mine), Some(T0 + 21 * HOUR));
        board(&mut slate, T0 + 24 * HOUR, &[cwt(GameStatus::Final)]);
        let _ = pass(&mut s, T0 + 24 * HOUR, &slate);
        let ended = sweep(&mut s, T0 + 24 * HOUR, &slate);
        assert!(ended.contains(&(mine, RemovalReason::Ended)), "{ended:?}");
        for id in [next_week, channel, listed] {
            assert!(ended.iter().all(|(gone, _)| *gone != id), "{id}");
        }
    }

    #[test]
    fn a_saved_stream_whose_game_left_the_board_goes_twelve_hours_after_it_began() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.stamp_open(T0);
        let mut slate = Slate::new();
        board(&mut slate, T0, &[cwt(GameStatus::InProgress)]);
        assert!(sweep(&mut s, T0, &slate).is_empty());
        // The app was closed for the end. The next day's board has other games.
        let mut slate = Slate::new();
        board(&mut slate, T0 + 11 * HOUR, &[brm(GameStatus::Scheduled)]);
        assert!(sweep(&mut s, T0 + 12 * HOUR - 1, &slate).is_empty());
        let old = sweep(&mut s, T0 + 12 * HOUR, &slate);
        assert_eq!(old, [(id.clone(), RemovalReason::OpenTooLong)]);
        // The same teams play again today, so the link is good for another game.
        board(&mut slate, T0 + 12 * HOUR, &[cwt(GameStatus::Scheduled)]);
        assert!(sweep(&mut s, T0 + 12 * HOUR, &slate).is_empty());
    }

    #[test]
    fn a_stream_added_after_the_final_is_not_taken_for_an_old_one() {
        let mut s = Session::default();
        let mut slate = Slate::new();
        board(&mut slate, T0, &[cwt(GameStatus::Final)]);
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.stamp_open(T0 + HOUR);
        assert!(sweep(&mut s, T0 + HOUR, &slate).is_empty());
        // Nor is it put on the ended game when it is opened to watch that again.
        s.assign_next(&id).unwrap();
        pass(&mut s, T0 + HOUR, &slate);
        assert!(sweep(&mut s, T0 + HOUR, &slate).is_empty());
        assert_eq!(pass(&mut s, T0 + HOUR, &slate)[0].game_id, None);
    }

    #[test]
    fn a_tile_from_an_older_save_is_matched_to_the_game_that_ended() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.assign_next(&id).unwrap();
        s.stamp_loaded(T0);
        let mut slate = Slate::new();
        board(&mut slate, T0 + 1, &[cwt(GameStatus::Final)]);
        assert_eq!(pass(&mut s, T0 + 1, &slate)[0].game_id, None);
        assert!(sweep(&mut s, T0 + 2, &slate).is_empty(), "the tile closes");
        let tiles = pass(&mut s, T0 + 2, &slate);
        assert_eq!(tiles[0].game_id.as_deref(), Some("cwt"));
        assert_eq!(s.ended_before(), [(0, RemovalReason::Ended)]);
    }

    #[test]
    fn an_undone_removal_has_its_times_back() {
        let mut s = Session::default();
        let id = link(&mut s, "Coldwater Tech at Ironwood State");
        s.assign_next(&id).unwrap();
        s.stamp_open(T0);
        let entry = s.sources.entries[0].id.clone();
        let taken = s.remove_entry(&entry, T0 + HOUR).unwrap();
        assert!(s.sources.opened.is_empty());
        s.restore_entry(taken, T0 + HOUR + 1).unwrap();
        assert_eq!(opened_at(&s, &id), Some(T0));
        assert_eq!(s.sources.entries[0].added_at, Some(T0));
    }

    #[test]
    fn the_log_has_an_end_and_never_an_address() {
        let mut s = Session::default();
        let id = link(&mut s, "");
        for n in 0..REMOVALS_KEPT as u64 + 5 {
            s.assign_next(&id).unwrap();
            s.stamp_open(T0 + n);
            s.retire(0, T0 + n, RemovalReason::OpenTooLong, None)
                .unwrap();
        }
        assert_eq!(s.removals.len(), REMOVALS_KEPT);
        assert_eq!(s.removals[0].at, T0 + 5);
        let text = serde_json::to_string(&s.removals).unwrap();
        assert!(!text.contains("example.org"), "{text}");
        assert!(text.contains(r#""reason":"open_too_long""#), "{text}");
    }
}
