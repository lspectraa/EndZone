//! What changed between two snapshots (ez-039).
//!
//! On a busy Saturday a snapshot is about 75 KB of JSON, and in most seconds three of its values
//! differ from the one before. The page has the last one, so the shell sends the difference:
//!
//! ```json
//! {"set": {"now": 1794679201000}, "in": {"games": {"in": {"3": {"set": {"clockSecs": 41}}}}}}
//! ```
//!
//! `set` holds new values by field name (or by place, for a list), `in` goes one level down and
//! `del` names fields that are no longer there. A list of another length and an object about
//! something else (another `id`) are sent whole, so the page can keep one object for one game. The
//! day's moments only get longer: a new one is set at the place after the last.
//! `src/bridge/patch.ts` puts it back together.

use crate::engine::{GameView, UiSnapshot};
use serde::ser::SerializeMap;
use serde::{Serialize, Serializer};
use serde_json::value::RawValue;
use std::collections::BTreeMap;
use std::sync::Arc;

#[derive(Debug, Default)]
pub struct Patch {
    /// The JSON as it would be in the whole snapshot. It is never read as a number, so an `f32`
    /// keeps its short form.
    set: Vec<(String, Box<RawValue>)>,
    inside: Vec<(String, Patch)>,
    del: Vec<String>,
}

impl Patch {
    /// What turns `old` into `new`.
    pub fn between(old: &UiSnapshot, new: &UiSnapshot) -> Self {
        let mut patch = Self::default();
        // Every field by name, so a new one does not compile until it is listed here.
        let UiSnapshot {
            now,
            mode,
            games,
            tiles,
            featured,
            pinned,
            director_on,
            audio_follow,
            audio_tile,
            caption,
            dwell,
            scores,
            toasts,
            news,
            news_rev,
            detail_rev,
            clips,
            data_status,
            slots,
            auto_style,
            auto_on,
            league_marks,
            news_teams,
            moments,
            day_summary,
            brackets,
            playoffs,
            removals,
        } = new;
        patch.field("now", &old.now, now);
        patch.field("mode", &old.mode, mode);
        // An unchanged game is the same `Arc`.
        let same = |a: &Arc<GameView>, b: &Arc<GameView>| Arc::ptr_eq(a, b) || a == b;
        patch.list("games", &old.games, games, same);
        patch.list("tiles", &old.tiles, tiles, PartialEq::eq);
        patch.field("featured", &old.featured, featured);
        patch.field("pinned", &old.pinned, pinned);
        patch.field("directorOn", &old.director_on, director_on);
        patch.field("audioFollow", &old.audio_follow, audio_follow);
        patch.field("audioTile", &old.audio_tile, audio_tile);
        patch.field("caption", &old.caption, caption);
        patch.field("dwell", &old.dwell, dwell);
        patch.list("scores", &old.scores, scores, PartialEq::eq);
        patch.field("toasts", &old.toasts, toasts);
        patch.list("news", &old.news, news, PartialEq::eq);
        patch.field("newsRev", &old.news_rev, news_rev);
        patch.field("detailRev", &old.detail_rev, detail_rev);
        patch.list("clips", &old.clips, clips, PartialEq::eq);
        // These are left out of the JSON when there is nothing to say.
        let was = (old.data_status.as_ref(), old.slots.as_ref());
        patch.sometimes("dataStatus", was.0, data_status.as_ref());
        patch.sometimes("slots", was.1, slots.as_ref());
        patch.field("autoStyle", &old.auto_style, auto_style);
        patch.field("autoOn", &old.auto_on, auto_on);
        patch.sometimes("leagueMarks", some(&old.league_marks), some(league_marks));
        patch.sometimes("newsTeams", some(&old.news_teams), some(news_teams));
        patch.growing("moments", &old.moments, moments);
        let was = old.day_summary.as_ref();
        patch.sometimes("daySummary", was, day_summary.as_ref());
        patch.sometimes("brackets", some(&old.brackets), some(brackets));
        patch.sometimes("playoffs", some(&old.playoffs), some(playoffs));
        patch.sometimes("removals", some(&old.removals), some(removals));
        patch
    }

    pub fn is_empty(&self) -> bool {
        self.set.is_empty() && self.inside.is_empty() && self.del.is_empty()
    }

    fn field<T: Serialize + PartialEq + ?Sized>(&mut self, name: &str, old: &T, new: &T) {
        if old != new {
            self.texts(name, &text(old), text(new));
        }
    }

    /// [`Patch::field`] that only writes out the places that differ.
    fn list<T: Serialize>(&mut self, name: &str, old: &[T], new: &[T], same: fn(&T, &T) -> bool) {
        if old.len() != new.len() {
            self.set.push((name.into(), text(new)));
            return;
        }
        let mut patch = Self::default();
        for (at, (old, new)) in old.iter().zip(new).enumerate() {
            if !same(old, new) {
                patch.texts(&at.to_string(), &text(old), text(new));
            }
        }
        if !patch.is_empty() {
            self.inside.push((name.into(), patch));
        }
    }

    /// A list that is added to at its end, and is left out of the JSON when it is empty. A longer
    /// one sends the new places. A shorter one is sent whole, as in [`Patch::list`].
    fn growing<T: Serialize + PartialEq>(&mut self, name: &str, old: &[Arc<T>], new: &[Arc<T>]) {
        if new.is_empty() {
            if !old.is_empty() {
                self.del.push(name.into());
            }
            return;
        }
        if old.is_empty() || new.len() < old.len() {
            self.set.push((name.into(), text(new)));
            return;
        }
        let mut patch = Self::default();
        for (at, new) in new.iter().enumerate() {
            let place = at.to_string();
            match old.get(at) {
                Some(old) if Arc::ptr_eq(old, new) || old == new => {}
                Some(old) => patch.texts(&place, &text(old), text(new)),
                None => patch.set.push((place, text(new))),
            }
        }
        if !patch.is_empty() {
            self.inside.push((name.into(), patch));
        }
    }

    fn sometimes<T: Serialize + PartialEq + ?Sized>(
        &mut self,
        name: &str,
        old: Option<&T>,
        new: Option<&T>,
    ) {
        match (old, new) {
            (Some(old), Some(new)) => self.field(name, old, new),
            (None, Some(new)) => self.set.push((name.into(), text(new))),
            (Some(_), None) => self.del.push(name.into()),
            (None, None) => {}
        }
    }

    fn texts(&mut self, name: &str, old: &RawValue, new: Box<RawValue>) {
        if old.get() == new.get() {
            return;
        }
        match Self::inside(old, &new) {
            Some(patch) => self.inside.push((name.into(), patch)),
            None => self.set.push((name.into(), new)),
        }
    }

    /// The difference between two values that are worth changing in place.
    fn inside(old: &RawValue, new: &RawValue) -> Option<Self> {
        let mut patch = Self::default();
        match (parts(old)?, parts(new)?) {
            (Parts::List(old), Parts::List(new)) if old.len() == new.len() => {
                for (at, (old, new)) in old.iter().zip(new).enumerate() {
                    patch.texts(&at.to_string(), old, new.to_owned());
                }
            }
            (Parts::Fields(old), Parts::Fields(new)) if named(&old) == named(&new) => {
                for (name, new) in &new {
                    match old.get(name) {
                        Some(old) => patch.texts(name, old, (*new).to_owned()),
                        None => patch.set.push((name.clone(), (*new).to_owned())),
                    }
                }
                let gone = old.keys().filter(|name| !new.contains_key(*name));
                patch.del.extend(gone.cloned());
            }
            _ => return None,
        }
        Some(patch)
    }
}

impl Serialize for Patch {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        struct Named<'a, T>(&'a [(String, T)]);
        impl<T: Serialize> Serialize for Named<'_, T> {
            fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.collect_map(self.0.iter().map(|(name, value)| (name, value)))
            }
        }
        let mut map = s.serialize_map(None)?;
        if !self.set.is_empty() {
            map.serialize_entry("set", &Named(&self.set))?;
        }
        if !self.inside.is_empty() {
            map.serialize_entry("in", &Named(&self.inside))?;
        }
        if !self.del.is_empty() {
            map.serialize_entry("del", &self.del)?;
        }
        map.end()
    }
}

/// A list that is left out of the JSON when it is empty.
fn some<T>(list: &Vec<T>) -> Option<&Vec<T>> {
    (!list.is_empty()).then_some(list)
}

fn text<T: Serialize + ?Sized>(value: &T) -> Box<RawValue> {
    // Snapshot types have string keys and no custom errors, so this cannot fail.
    serde_json::value::to_raw_value(value).unwrap_or_else(|_| RawValue::NULL.to_owned())
}

enum Parts<'a> {
    List(Vec<&'a RawValue>),
    Fields(BTreeMap<String, &'a RawValue>),
}

/// None for a string, a number, a boolean or null.
fn parts(value: &RawValue) -> Option<Parts<'_>> {
    let text = value.get();
    match text.as_bytes().first()? {
        b'[' => serde_json::from_str(text).ok().map(Parts::List),
        b'{' => serde_json::from_str(text).ok().map(Parts::Fields),
        _ => None,
    }
}

fn named<'a>(fields: &BTreeMap<String, &'a RawValue>) -> Option<&'a str> {
    fields.get("id").map(|id| id.get())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::demo;
    use crate::engine::EngineMode;
    use crate::health::{DataStatus, DataStatusKind, Severity};
    use crate::model::{LeagueMark, Sport};
    use crate::sim::Rng;
    use crate::timeline::{DayResult, DaySummary, Moment, ResultSide};
    use serde_json::Value;

    /// What the page does with a patch (`src/bridge/patch.ts`).
    fn apply(value: &mut Value, patch: &Value) {
        fn slot<'v>(value: &'v mut Value, name: &str) -> &'v mut Value {
            match value {
                Value::Array(list) => {
                    let at = name.parse::<usize>().unwrap();
                    if at == list.len() {
                        list.push(Value::Null);
                    }
                    &mut list[at]
                }
                Value::Object(fields) => fields.entry(name).or_insert(Value::Null),
                other => panic!("nothing in {other} to change"),
            }
        }
        for (part, change) in patch.as_object().unwrap() {
            match (part.as_str(), change) {
                ("set", Value::Object(new)) => {
                    for (name, new) in new {
                        *slot(value, name) = new.clone();
                    }
                }
                ("in", Value::Object(inner)) => {
                    for (name, inner) in inner {
                        apply(slot(value, name), inner);
                    }
                }
                ("del", Value::Array(names)) => {
                    for name in names {
                        let fields = value.as_object_mut().unwrap();
                        assert!(fields.remove(name.as_str().unwrap()).is_some());
                    }
                }
                other => panic!("{other:?} is no part of a patch"),
            }
        }
    }

    fn json<T: Serialize>(value: &T) -> Value {
        serde_json::from_str(&serde_json::to_string(value).unwrap()).unwrap()
    }

    /// Patches `old` and compares every value with the whole of `new`. Returns the patch's size.
    fn check(old: &UiSnapshot, new: &UiSnapshot, why: &str) -> usize {
        let patch = serde_json::to_string(&Patch::between(old, new)).unwrap();
        let mut patched = json(old);
        apply(&mut patched, &serde_json::from_str(&patch).unwrap());
        assert_eq!(patched, json(new), "{why}: {patch}");
        patch.len()
    }

    #[test]
    fn a_patched_snapshot_equals_the_whole_one() {
        // Ten minutes of the demo: scores, cuts, breaks, toasts, clips, the phone's screens.
        let frames = demo::export_timeline(7, 600, 1_000);
        let (mut sent, mut whole) = (0, 0);
        for pair in frames.windows(2) {
            sent += check(&pair[0], &pair[1], "the next second");
            whole += serde_json::to_string(&pair[1]).unwrap().len();
        }
        assert!(sent * 20 < whole, "{sent} bytes for {whole}");
        // Any two moments, in either direction, as after a page that missed some.
        let mut rng = Rng::new(39);
        let mut any = || &frames[(rng.next_u64() % frames.len() as u64) as usize];
        for _ in 0..60 {
            check(any(), any(), "any two moments");
        }
        assert!(Patch::between(&frames[9], &frames[9].clone()).is_empty());
    }

    #[test]
    fn fields_that_are_left_out_of_the_json_come_and_go() {
        let bare = demo::export_timeline(7, 0, 1_000).remove(0);
        let full = UiSnapshot {
            mode: EngineMode::Live,
            data_status: Some(DataStatus {
                kind: DataStatusKind::Offline,
                severity: Severity::Warning,
                title: "Offline".into(),
                message: "Trying again.".into(),
                retry_in_ms: Some(4_000),
                data_age_ms: None,
                actions: Vec::new(),
            }),
            slots: None,
            league_marks: vec![LeagueMark {
                sport: Sport::CollegeFootball,
                label: "HL".into(),
                name: "Harbor League".into(),
                logo: Some("ezlogo://localhost/1".into()),
                logo_dark: None,
            }],
            news_teams: demo::catalog().into_iter().take(2).collect(),
            ..bare.clone()
        };
        assert!(bare.slots.is_some() && bare.data_status.is_none());
        check(&bare, &full, "in");
        check(&full, &bare, "out");
        let mut other = full.clone();
        other.news_teams.pop();
        other.league_marks[0].logo = None;
        other.data_status.as_mut().unwrap().retry_in_ms = None;
        check(&full, &other, "changed");
    }

    #[test]
    fn a_score_in_a_bracket_is_sent_without_the_rest_of_it() {
        use crate::data::espn::EspnAdapter;
        use crate::data::DataAdapter;
        use crate::engine::{Engine, EngineConfig};
        let mut engine = Engine::new(EngineMode::Live, EngineConfig::default());
        let none = engine.tick(0);
        let board = include_str!("../fixtures/espn/recorded/college-football-playoff-2026.json");
        let mut games = EspnAdapter::new(true).parse_scoreboard(board).unwrap();
        engine.ingest_scoreboard(0, games.clone());
        let before = engine.tick(1_000);
        check(&none, &before, "in");
        check(&before, &none, "out");
        let on = games.iter_mut().find(|g| g.status.is_live()).unwrap();
        on.home_score += 7;
        engine.ingest_scoreboard(2_000, games);
        let after = engine.tick(2_000);
        assert_ne!(before.brackets, after.brackets);
        let sent = check(&before, &after, "a touchdown");
        let whole = serde_json::to_string(&after.brackets).unwrap().len();
        assert!(sent * 5 < whole, "{sent} bytes, the bracket is {whole}");
    }

    #[test]
    fn a_new_moment_is_sent_without_the_ones_before_it() {
        let moment = |id: u64, label: &str| {
            Arc::new(Moment {
                id,
                game_id: "g1".into(),
                at: id * 60_000,
                sport: Sport::CollegeFootball,
                matchup: "CWT–IWS".into(),
                label: label.into(),
                team: Some("CWT".into()),
                clock: Some("Q4 1:58".into()),
                score: Some([21, 20]),
                tier: 2,
            })
        };
        let bare = demo::export_timeline(7, 0, 1_000).remove(0);
        let with = |moments: &[Arc<Moment>]| UiSnapshot {
            moments: moments.to_vec(),
            ..bare.clone()
        };
        let sent = |old: &UiSnapshot, new: &UiSnapshot| json(&Patch::between(old, new));
        let [one, two, three] = [1, 2, 3].map(|id| moment(id, "Touchdown"));
        let list = with(&[one.clone(), two.clone()]);
        check(&with(&[]), &list, "the first ones");
        check(&list, &with(&[]), "a new day");
        let longer = with(&[one.clone(), two.clone(), three.clone()]);
        check(&list, &longer, "one more");
        assert_eq!(
            sent(&list, &longer),
            serde_json::json!({"in": {"moments": {"set": {"2": json(&three)}}}})
        );
        // The play type came later, with one more.
        let named = moment(2, "Go-ahead touchdown");
        let changed = with(&[one, named, three.clone()]);
        check(&list, &changed, "one changed, one more");
        assert_eq!(
            sent(&list, &changed),
            serde_json::json!({"in": {"moments": {
                "set": {"2": json(&three)},
                "in": {"1": {"set": {"label": "Go-ahead touchdown"}}},
            }}})
        );
        check(&longer, &with(&[two, three]), "the oldest left");
        assert!(Patch::between(&longer, &longer.clone()).is_empty());
    }

    #[test]
    fn the_day_summary_comes_and_goes() {
        let side = |name: &str, score| ResultSide {
            name: name.into(),
            rank: None,
            score: Some(score),
            favorite: false,
        };
        let row = DayResult {
            game_id: "g1".into(),
            sport: Sport::CollegeFootball,
            sides: [side("Coldwater Tech", 24), side("Ironwood State", 20)],
            won: true,
            low: None,
            pregame_pct: Some(12),
            how: None,
        };
        let summary = |finals| {
            Some(Arc::new(DaySummary {
                at: 0,
                finals,
                swings: vec![],
                upsets: vec![row.clone()],
                favorites: vec![],
            }))
        };
        let bare = demo::export_timeline(7, 0, 1_000).remove(0);
        assert!(json(&bare).get("daySummary").is_none());
        let with = |finals| UiSnapshot {
            day_summary: summary(finals),
            ..bare.clone()
        };
        check(&bare, &with(8), "the last game is over");
        check(&with(8), &with(9), "one more final");
        check(&with(9), &bare, "a new day");
        assert!(Patch::between(&with(8), &with(8)).is_empty());
    }

    /// The same cases `src/bridge/patch.test.ts` puts back together.
    #[test]
    fn the_pages_fixture_is_what_this_writes() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            old: Box<RawValue>,
            new: Box<RawValue>,
            patch: Value,
        }
        let cases: Vec<Case> =
            serde_json::from_str(include_str!("../fixtures/patch.json")).unwrap();
        for case in cases {
            // Written out again, so spaces in the file do not count.
            let [old, new] = [&case.old, &case.new].map(|v| text(&json(v)));
            let patch = json(&Patch::inside(&old, &new).unwrap());
            assert_eq!(patch, case.patch, "{}", case.name);
            let mut patched = json(&old);
            apply(&mut patched, &patch);
            assert_eq!(patched, json(&new), "{}", case.name);
        }
    }

    #[test]
    fn a_short_decimal_stays_short() {
        let old = demo::export_timeline(7, 0, 1_000).remove(0);
        let mut new = old.clone();
        Arc::make_mut(&mut new.games[0]).home_wp = Some(0.3);
        let patch = serde_json::to_string(&Patch::between(&old, &new)).unwrap();
        let wanted = r#"{"in":{"games":{"in":{"0":{"set":{"homeWp":0.3}}}}}}"#;
        assert_eq!(patch, wanted);
    }
}
