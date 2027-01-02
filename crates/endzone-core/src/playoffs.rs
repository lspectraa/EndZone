//! Playoff brackets for every league that has one, and the projected one before that (ez-091).
//!
//! A bracket is read when the user opens it, never in the background. First the seeds (the
//! standings, the ranking or the projected field), which also say where in its season the league
//! is. In the regular season they are put in their places: that is the projection. Once the teams
//! are set the games are read too, and the real bracket is drawn from them instead. In the
//! off-season it is the last one that was played.
//!
//! What was read is kept. The scores of a game that is on one of the app's boards come from there,
//! with its stream delay. ADR-021, see docs/adrs/021-playoffs-for-every-sport.md.
//!
//! The College Football Playoff is on the board the app polls while it is on, and is drawn from
//! there ([`crate::bracket`], ADR-020).

mod draw;
mod format;

use crate::bracket::{self, BracketSpot, BracketView};
use crate::data::parse::parse_iso8601_ms;
use crate::engine::GameView;
use crate::model::{Game, GameId, GameStatus, Millis, SeasonType, Sport, Team};
use crate::session::civil_date;
use draw::Played;
use format::{Boards, Field, League, Places, LEAGUES};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// Where the seeds of a projection come from, which the screen says next to them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SeedSource {
    Standings,
    /// The playoff committee's ranking.
    Committee,
    /// The writers' poll, until the committee has one.
    Poll,
    /// The data feed's own projected tournament field.
    ProjectedField,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SeedRow {
    pub team: Team,
    /// The conference or league: "AFC", "East", "AL". For college football the conference's name.
    pub group: String,
    pub division: String,
    /// Place in the group, 1 first.
    pub rank: u8,
    /// The line of the college tournament. `None` for a team that is not in the field.
    pub line: Option<u8>,
    pub games: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PartKind {
    Preseason,
    Regular,
    PlayIn,
    Postseason,
    OffSeason,
}

/// A part of a season, as the feed's calendar has it.
#[derive(Debug, Clone, PartialEq)]
pub struct SeasonPart {
    /// The feed's year of the season: the one it ends in, for football the one it starts in.
    pub season: u16,
    /// "2026-27".
    pub name: String,
    pub kind: PartKind,
    pub starts: Millis,
    pub ends: Millis,
}

/// The seeds of a league, and its calendar.
#[derive(Debug, Clone, PartialEq)]
pub struct SeedSheet {
    pub season: u16,
    pub calendar: Vec<SeasonPart>,
    /// When the feed last worked them out. `None` when it does not say.
    pub updated: Option<Millis>,
    pub from: SeedSource,
    pub rows: Vec<SeedRow>,
}

impl SeedSheet {
    /// The part of the season a time is in. Between two, the one before.
    fn part(&self, now: Millis) -> Option<&SeasonPart> {
        self.calendar
            .iter()
            .filter(|p| p.starts <= now)
            .max_by_key(|p| p.starts)
    }
}

/// Something to read for a bracket.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum PlayoffRead {
    /// The seeds of now, or the last ones of a season.
    Seeds(Option<u16>),
    /// The scoreboard of a week of a season's playoffs, or of a day or a month.
    Week {
        season: u16,
        week: u16,
    },
    Day(u16, u8, u8),
    Month(u16, u8),
    /// The record that says where a game is in its tournament.
    Place(GameId),
}

/// What came back.
#[derive(Debug, Clone)]
pub enum PlayoffAnswer {
    Seeds(SeedSheet),
    Games(Vec<Game>),
    Place(BracketSpot),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayoffState {
    Loading,
    Ready,
    /// The feed did not answer, or not with something to draw.
    Failed,
    /// The season has started and nobody has played.
    Early,
    /// The feed has no playoffs of this league at the moment.
    None,
    /// The app is not on live data.
    NoFeed,
}

/// A league's playoffs as the screen shows them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayoffView {
    pub sport: Sport,
    pub state: PlayoffState,
    /// The season the bracket is of: "2026-27".
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub season: String,
    /// Set for a projection: nobody is in yet, and these are the seeds of `as_of`. Absent for the
    /// real bracket.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub projected: Option<SeedSource>,
    /// When the seeds or the scores are from. Absent once every game is over.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub as_of: Option<Millis>,
    /// The season is over, and the next one has not started.
    #[serde(default)]
    pub off_season: bool,
    /// Something could not be read, so games may be missing or old.
    #[serde(default)]
    pub partial: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bracket: Option<BracketView>,
}

impl PlayoffView {
    fn just(sport: Sport, state: PlayoffState) -> Self {
        Self {
            sport,
            state,
            season: String::new(),
            projected: None,
            as_of: None,
            off_season: false,
            partial: false,
            bracket: None,
        }
    }
}

/// Opening a bracket again within this time reads nothing again.
const FRESH_MS: Millis = 10 * 60_000;
/// The teams are set a few days before the feed's calendar says the playoffs start.
const SET_BEFORE_MS: Millis = 4 * DAY_MS;
/// A champion this long ago: the season is over, whatever the calendar says.
const SEASON_OVER_MS: Millis = 14 * DAY_MS;
/// A day's or a month's games are all over this long after it, in every time zone.
const DAY_OVER_MS: Millis = 36 * 60 * 60_000;
/// The next games are on the schedule about this far ahead.
const AHEAD_MS: Millis = 7 * DAY_MS;
/// A game that was on no board for this long is shown as it was read, unless it was over.
const GONE_AFTER_MS: Millis = 10 * 60_000;
const DAY_MS: Millis = 86_400_000;
/// The college tournament's teams are set in the middle of March.
const MARCH_SET: (u32, u32) = (3, 14);

/// The sports with a bracket, in the order of [`LEAGUES`].
pub fn sports() -> impl Iterator<Item = Sport> {
    LEAGUES.iter().map(|l| l.sport)
}

#[derive(Debug, Clone)]
enum Answered {
    Seeds(SeedSheet),
    Games(Vec<(Arc<Game>, Arc<GameView>)>),
    Place(BracketSpot),
}

#[derive(Debug, Clone)]
struct Kept {
    at: Millis,
    /// To be read again. It is shown until then.
    stale: bool,
    answer: Answered,
}

/// One league's reads and its bracket.
#[derive(Debug, Clone)]
struct Desk {
    league: &'static League,
    opened: Millis,
    kept: BTreeMap<PlayoffRead, Kept>,
    failed: BTreeSet<PlayoffRead>,
    /// The games of it that are on the app's boards, as the screen shows them.
    shown: BTreeMap<GameId, (Arc<GameView>, Millis)>,
    changed: bool,
}

/// The playoffs the user has opened.
#[derive(Debug, Clone, Default)]
pub struct PlayoffBook {
    desks: BTreeMap<Sport, Desk>,
    views: Vec<Arc<PlayoffView>>,
}

impl PlayoffBook {
    /// The user opened this sport's bracket, or asked to try again. `live`: the app is on live
    /// data.
    pub fn open(&mut self, now: Millis, sport: Sport, live: bool) {
        let Some(league) = League::of(sport) else {
            return;
        };
        if !live {
            self.show(PlayoffView::just(sport, PlayoffState::NoFeed));
            return;
        }
        let desk = self.desks.entry(sport).or_insert_with(|| Desk {
            league,
            opened: now,
            kept: BTreeMap::new(),
            failed: BTreeSet::new(),
            shown: BTreeMap::new(),
            changed: true,
        });
        desk.open(now);
        self.draw(now);
    }

    /// What is still to be read for the brackets that were opened.
    pub fn unread(&self) -> impl Iterator<Item = (Sport, PlayoffRead)> + '_ {
        self.desks.iter().flat_map(|(sport, desk)| {
            desk.reads()
                .into_iter()
                .filter(|read| desk.is_open(read))
                .map(|read| (*sport, read))
        })
    }

    pub fn learn(&mut self, now: Millis, sport: Sport, read: PlayoffRead, answer: PlayoffAnswer) {
        let Some(desk) = self.desks.get_mut(&sport) else {
            return;
        };
        let answer = match answer {
            PlayoffAnswer::Seeds(sheet) => Answered::Seeds(sheet),
            PlayoffAnswer::Place(spot) => Answered::Place(spot),
            PlayoffAnswer::Games(games) => Answered::Games(
                games
                    .into_iter()
                    .filter(|g| desk.league.holds(g))
                    .map(Arc::new)
                    .map(|g| (g.clone(), Arc::new(GameView::as_read(g))))
                    .collect(),
            ),
        };
        desk.failed.remove(&read);
        desk.changed = true;
        desk.kept.insert(
            read,
            Kept {
                at: now,
                stale: false,
                answer,
            },
        );
    }

    /// It could not be read. It is asked for again when the user opens the bracket again.
    pub fn failed(&mut self, sport: Sport, read: PlayoffRead) {
        if let Some(desk) = self.desks.get_mut(&sport) {
            desk.failed.insert(read);
            desk.changed = true;
        }
    }

    /// The playoffs that were opened. An unchanged one keeps its `Arc`.
    pub fn views(&self) -> &[Arc<PlayoffView>] {
        &self.views
    }

    /// Take in the games as the app's boards have them now.
    pub fn update<'a>(&mut self, now: Millis, games: impl Iterator<Item = &'a Arc<GameView>>) {
        if self.desks.is_empty() {
            return;
        }
        for view in games.filter(|v| !v.off_board) {
            if let Some(desk) = self.desks.get_mut(&view.sport) {
                desk.take_in(now, view);
            }
        }
        for desk in self.desks.values_mut() {
            let known = desk.shown.len();
            desk.shown.retain(|_, (view, seen)| {
                view.status == GameStatus::Final || now.saturating_sub(*seen) < GONE_AFTER_MS
            });
            desk.changed |= desk.shown.len() != known;
        }
        self.draw(now);
    }

    fn draw(&mut self, now: Millis) {
        let drawn: Vec<PlayoffView> = self
            .desks
            .values_mut()
            .filter_map(|d| std::mem::take(&mut d.changed).then(|| d.view(now)))
            .collect();
        for view in drawn {
            self.show(view);
        }
    }

    fn show(&mut self, view: PlayoffView) {
        match self.views.iter_mut().find(|v| v.sport == view.sport) {
            Some(was) if **was == view => {}
            Some(was) => *was = Arc::new(view),
            None => self.views.push(Arc::new(view)),
        }
    }
}

impl League {
    /// A playoff game of this league. The feed has the NBA's play-in as a season of its own, which
    /// the game model does not know.
    fn holds(&self, g: &Game) -> bool {
        let played = !matches!(
            g.season(),
            Some(SeasonType::Regular | SeasonType::Preseason)
        );
        played
            && g.note
                .as_deref()
                .is_some_and(|n| self.round_of(n).is_some())
    }
}

impl Desk {
    fn open(&mut self, now: Millis) {
        self.opened = now;
        self.changed = true;
        self.failed.clear();
        for (read, kept) in &mut self.kept {
            kept.stale |= now.saturating_sub(kept.at) >= FRESH_MS && !read.is_final(kept.at);
        }
    }

    fn is_open(&self, read: &PlayoffRead) -> bool {
        !self.failed.contains(read) && self.kept.get(read).is_none_or(|k| k.stale)
    }

    fn take_in(&mut self, now: Millis, view: &Arc<GameView>) {
        if let Some((was, seen)) = self.shown.get_mut(&view.id) {
            *seen = now;
            self.changed |= !Arc::ptr_eq(was, view);
            *was = view.clone();
            return;
        }
        let ours = self.read_games().any(|(g, _)| g.id == view.id);
        if ours {
            self.shown.insert(view.id.clone(), (view.clone(), now));
            self.changed = true;
        }
    }

    fn read_games(&self) -> impl Iterator<Item = &(Arc<Game>, Arc<GameView>)> {
        self.kept.values().flat_map(|k| match &k.answer {
            Answered::Games(games) => games.as_slice(),
            _ => &[],
        })
    }

    fn sheet(&self, season: Option<u16>) -> Option<(&SeedSheet, Millis)> {
        let kept = self.kept.get(&PlayoffRead::Seeds(season))?;
        match &kept.answer {
            Answered::Seeds(sheet) => Some((sheet, kept.at)),
            _ => None,
        }
    }

    /// The season whose real bracket is worth reading. `None` while only a projection is possible.
    fn real_season(&self, sheet: &SeedSheet) -> Option<u16> {
        let now = self.opened;
        match sheet.part(now) {
            Some(p) if p.kind == PartKind::Regular => {
                (now + SET_BEFORE_MS >= p.ends).then_some(p.season)
            }
            Some(p) if matches!(p.kind, PartKind::PlayIn | PartKind::Postseason) => Some(p.season),
            // Also before the first day the calendar has.
            _ => Some(self.last_played(sheet)),
        }
    }

    /// The last season with playoffs, from between two seasons.
    fn last_played(&self, sheet: &SeedSheet) -> u16 {
        if matches!(self.league.boards, Boards::March) {
            let (year, month, day) = civil_date(self.opened);
            let year = year as u16;
            return if (month, day) >= MARCH_SET {
                year
            } else {
                year - 1
            };
        }
        let played = sheet
            .calendar
            .iter()
            .filter(|p| p.kind == PartKind::Postseason && p.starts <= self.opened)
            .max_by_key(|p| p.starts);
        played.map_or(sheet.season.saturating_sub(1), |p| p.season)
    }

    /// Everything this bracket is drawn from, read or not.
    fn reads(&self) -> Vec<PlayoffRead> {
        let mut reads = vec![PlayoffRead::Seeds(None)];
        let Some((sheet, _)) = self.sheet(None) else {
            return reads;
        };
        let Some(season) = self.real_season(sheet) else {
            return reads;
        };
        let by_seeds = matches!(self.league.places, Places::Seeds(_) | Places::Divisions);
        if by_seeds && sheet.season != season {
            reads.push(PlayoffRead::Seeds(Some(season)));
        }
        match self.league.boards {
            Boards::Weeks(weeks) => reads.extend(weeks.iter().map(|week| PlayoffRead::Week {
                season,
                week: *week,
            })),
            Boards::Dates => reads.extend(self.dates(season)),
            Boards::March => {
                reads.extend([PlayoffRead::Month(season, 3), PlayoffRead::Month(season, 4)]);
                let games = self.games();
                let places = draw::unplaced(self.league, &games, &self.spots());
                reads.extend(places.into_iter().map(PlayoffRead::Place));
            }
        }
        reads
    }

    /// The days of the month the playoffs start in, then whole months. Most of the first month is
    /// regular season, and its board can be larger than the shell takes.
    fn dates(&self, season: u16) -> Vec<PlayoffRead> {
        let sheets = [self.sheet(None), self.sheet(Some(season))];
        let parts: Vec<&SeasonPart> = sheets
            .iter()
            .flatten()
            .flat_map(|(s, _)| &s.calendar)
            .filter(|p| p.season == season)
            .filter(|p| matches!(p.kind, PartKind::PlayIn | PartKind::Postseason))
            .collect();
        let (Some(starts), Some(ends)) = (
            parts.iter().map(|p| p.starts).min(),
            parts.iter().map(|p| p.ends).max(),
        ) else {
            return Vec::new();
        };
        // The calendar's days end at midnight on the Pacific coast, which is the next day in UTC.
        let last = ends
            .saturating_sub(DAY_MS / 2)
            .min(self.opened.max(starts) + AHEAD_MS);
        let first_month = civil_date(starts).1;
        let mut reads = Vec::new();
        let mut at = starts;
        while at <= last {
            let (y, m, d) = civil_date(at);
            let (y, m, d) = (y as u16, m as u8, d as u8);
            if u32::from(m) == first_month {
                reads.push(PlayoffRead::Day(y, m, d));
            } else if reads.last() != Some(&PlayoffRead::Month(y, m)) {
                reads.push(PlayoffRead::Month(y, m));
            }
            at += DAY_MS;
        }
        reads
    }

    fn spots(&self) -> BTreeMap<GameId, BracketSpot> {
        self.kept
            .iter()
            .filter_map(|(read, kept)| match (read, &kept.answer) {
                (PlayoffRead::Place(game), Answered::Place(spot)) => {
                    Some((game.clone(), spot.clone()))
                }
                _ => None,
            })
            .collect()
    }

    /// Every game that was read, once, each as the app's own board shows it when it is there.
    fn games(&self) -> Vec<Played> {
        let games: BTreeMap<&GameId, Played> = self
            .read_games()
            .map(|(game, view)| {
                let shown = self.shown.get(&game.id).map(|(view, _)| view);
                let played = Played {
                    game: game.clone(),
                    view: shown.unwrap_or(view).clone(),
                };
                (&game.id, played)
            })
            .collect();
        games.into_values().collect()
    }

    fn view(&self, now: Millis) -> PlayoffView {
        let sport = self.league.sport;
        let just = |state| PlayoffView::just(sport, state);
        let partial = !self.failed.is_empty();
        let Some((sheet, read_at)) = self.sheet(None) else {
            return just(if partial {
                PlayoffState::Failed
            } else {
                PlayoffState::Loading
            });
        };
        // A first look waits for every answer. After that the old ones are shown until new ones come.
        let waiting = self
            .reads()
            .iter()
            .any(|r| self.is_open(r) && !self.kept.contains_key(r));
        if waiting {
            return just(PlayoffState::Loading);
        }
        let part = sheet.part(self.opened);
        let between =
            part.is_none_or(|p| matches!(p.kind, PartKind::Preseason | PartKind::OffSeason));
        if let Some(season) = self.real_season(sheet) {
            let must_be_set = part.is_some_and(|p| p.kind == PartKind::Regular);
            if let Some(bracket) = self.real(season, must_be_set) {
                let over = draw::champion_at(&bracket)
                    .is_some_and(|at| now.saturating_sub(at) >= SEASON_OVER_MS);
                return PlayoffView {
                    season: self.season_name(season),
                    as_of: self.scores_from(),
                    off_season: between || over,
                    partial,
                    bracket: Some(bracket),
                    ..just(PlayoffState::Ready)
                };
            }
        }
        if between {
            return just(if partial {
                PlayoffState::Failed
            } else {
                PlayoffState::None
            });
        }
        if sheet.rows.iter().all(|r| r.games == 0) {
            return just(PlayoffState::Early);
        }
        match self.league.field(sheet) {
            Some(field) => PlayoffView {
                season: self.season_name(sheet.season),
                projected: Some(sheet.from),
                as_of: Some(sheet.updated.unwrap_or(read_at)),
                partial,
                bracket: Some(draw::draw(self.league, &field, &[])),
                ..just(PlayoffState::Ready)
            },
            None => just(PlayoffState::None),
        }
    }

    /// The real bracket of a season. `None` while its teams are not known.
    fn real(&self, season: u16, must_be_set: bool) -> Option<BracketView> {
        let games = self.games();
        if !draw::has_teams(self.league, &games) {
            return None;
        }
        let field = self.real_field(season, &games)?;
        if must_be_set && !draw::is_set(self.league, &field, &games) {
            return None;
        }
        if matches!(self.league.places, Places::Ranking) {
            return bracket::from_games(
                self.league.sport,
                games.iter().map(|p| (&p.game, &p.view)),
            );
        }
        Some(draw::draw(self.league, &field, &games))
    }

    fn real_field(&self, season: u16, games: &[Played]) -> Option<Field> {
        match self.league.places {
            Places::Lines => draw::regions(self.league, games, &self.spots()),
            _ => {
                let now = self.sheet(None).filter(|(s, _)| s.season == season);
                let (sheet, _) = now.or_else(|| self.sheet(Some(season)))?;
                self.league.field(sheet)
            }
        }
    }

    /// "2026-27", as the feed's calendar has it.
    fn season_name(&self, season: u16) -> String {
        self.kept
            .values()
            .find_map(|k| match &k.answer {
                Answered::Seeds(s) => s.calendar.iter().find(|p| p.season == season),
                _ => None,
            })
            .map_or_else(|| season.to_string(), |p| p.name.clone())
    }

    /// When the boards that can still change were read.
    fn scores_from(&self) -> Option<Millis> {
        self.kept
            .iter()
            .filter(|(read, kept)| {
                matches!(kept.answer, Answered::Games(_)) && !read.is_final(kept.at)
            })
            .map(|(_, kept)| kept.at)
            .min()
    }
}

impl PlayoffRead {
    /// Read at `at`, the answer stays the same.
    fn is_final(&self, at: Millis) -> bool {
        let day = |y: u16, m: u8, d: u8| parse_iso8601_ms(&format!("{y:04}-{m:02}-{d:02}T00:00Z"));
        let over = match self {
            PlayoffRead::Seeds(season) => return season.is_some(),
            PlayoffRead::Place(_) => return true,
            // The football seasons end in January and February of the year after.
            PlayoffRead::Week { season, .. } => day(season + 1, 3, 1),
            PlayoffRead::Day(y, m, d) => day(*y, *m, *d).map(|from| from + DAY_MS),
            PlayoffRead::Month(y, 12) => day(y + 1, 1, 1),
            PlayoffRead::Month(y, m) => day(*y, m + 1, 1),
        };
        over.is_some_and(|over| at >= over + DAY_OVER_MS)
    }
}

#[cfg(test)]
#[path = "playoffs/tests.rs"]
mod tests;
