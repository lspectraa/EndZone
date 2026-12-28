//! A competitor's `statistics[]`, read without a detour (ez-039).
//!
//! A basketball board sends some twenty entries for each team, each with five or six fields, and
//! the app shows six of them. Reading the list into JSON values first, to be able to skip a bad
//! entry, was most of the time a college basketball board took. Here every entry is read in place:
//! an entry that is not shown leaves nothing behind, and a bad one is still skipped.

use super::{shown_stat, EspnStat};
use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use std::borrow::Cow;
use std::fmt;

/// The entries whose name a stat row uses. `null` is no entries; anything else that is not a list
/// is an error, as it is for the other lists of a board.
pub(super) fn shown<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<EspnStat>, D::Error> {
    struct List;
    impl<'de> Visitor<'de> for List {
        type Value = Vec<EspnStat>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a list")
        }
        fn visit_unit<E>(self) -> Result<Self::Value, E> {
            Ok(Vec::new())
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut list: A) -> Result<Self::Value, A::Error> {
            let mut out = Vec::new();
            while let Some(Any(entry)) = list.next_element::<Any<Entry>>()? {
                out.extend(entry.and_then(|e| e.0));
            }
            Ok(out)
        }
    }
    d.deserialize_any(List)
}

/// A value of the kind `T` reads, or `None` for a value of any other kind.
struct Any<T>(Option<T>);

/// The kinds of value a `T` is read from. The rest is `None`.
trait Read<'de>: Sized {
    fn text(_: Cow<'de, str>) -> Option<Self> {
        None
    }
    fn object<A: MapAccess<'de>>(mut map: A) -> Result<Option<Self>, A::Error> {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        Ok(None)
    }
}

impl<'de, T: Read<'de>> Deserialize<'de> for Any<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Kinds<T>(std::marker::PhantomData<T>);
        impl<'de, T: Read<'de>> Visitor<'de> for Kinds<T> {
            type Value = Any<T>;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("any value")
            }
            fn visit_unit<E>(self) -> Result<Self::Value, E> {
                Ok(Any(None))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
                Ok(Any(None))
            }
            fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
                Ok(Any(None))
            }
            fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
                Ok(Any(None))
            }
            fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
                Ok(Any(None))
            }
            fn visit_borrowed_str<E>(self, v: &'de str) -> Result<Self::Value, E> {
                Ok(Any(T::text(Cow::Borrowed(v))))
            }
            fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
                Ok(Any(T::text(Cow::Owned(v.to_owned()))))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut list: A) -> Result<Self::Value, A::Error> {
                while list.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Any(None))
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                T::object(map).map(Any)
            }
        }
        d.deserialize_any(Kinds(std::marker::PhantomData))
    }
}

impl<'de> Read<'de> for Cow<'de, str> {
    fn text(v: Cow<'de, str>) -> Option<Self> {
        Some(v)
    }
}

/// One entry: the stat, or nothing when it is bad or not shown.
struct Entry(Option<EspnStat>);

impl<'de> Read<'de> for Entry {
    fn object<A: MapAccess<'de>>(mut map: A) -> Result<Option<Self>, A::Error> {
        // A field that is missing is empty. One that is there and not a text makes the entry bad.
        let (mut name, mut value) = (Some(Cow::Borrowed("")), Some(Cow::Borrowed("")));
        // (`Cow` on its own would copy every key.)
        while let Some(Any(key)) = map.next_key::<Any<Cow<'de, str>>>()? {
            match key.as_deref().unwrap_or_default() {
                "name" => name = map.next_value::<Any<Cow<'de, str>>>()?.0,
                "displayValue" => value = map.next_value::<Any<Cow<'de, str>>>()?.0,
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        let stat = name.zip(value).and_then(|(name, value)| {
            Some(EspnStat {
                name: shown_stat(&name)?,
                display_value: value.into_owned(),
            })
        });
        Ok(Some(Entry(stat)))
    }
}

#[cfg(test)]
mod tests {
    use super::super::skip_bad;
    use super::*;

    /// The entry as it was read before: any name, kept until a row asks for it.
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Before {
        #[serde(default)]
        name: String,
        #[serde(default)]
        display_value: String,
    }

    #[derive(serde::Deserialize)]
    struct Old {
        #[serde(default, deserialize_with = "skip_bad")]
        statistics: Vec<Before>,
    }

    #[derive(serde::Deserialize)]
    struct New {
        #[serde(default, deserialize_with = "shown")]
        statistics: Vec<EspnStat>,
    }

    fn both(body: &str) -> Option<Vec<EspnStat>> {
        let old = serde_json::from_str::<Old>(body).ok().map(|b| {
            b.statistics
                .into_iter()
                .filter_map(|s| {
                    Some(EspnStat {
                        name: shown_stat(&s.name)?,
                        display_value: s.display_value,
                    })
                })
                .collect::<Vec<_>>()
        });
        let new = serde_json::from_str::<New>(body).ok().map(|b| b.statistics);
        assert_eq!(new, old, "{body}");
        new
    }

    #[test]
    fn the_shown_stats_are_read_as_before() {
        let read = both(
            r#"{"statistics":[
                {"name":"rebounds","abbreviation":"REB","displayValue":"31","rankDisplayValue":"4th"},
                {"name":"avgPoints","displayValue":"71.2"},
                {"displayValue":"44.1","name":"fieldGoalPct","athlete":{"name":"assists"}}
            ]}"#,
        );
        let names = |r: &[EspnStat]| r.iter().map(|s| s.name).collect::<Vec<_>>();
        assert_eq!(names(&read.unwrap()), ["rebounds", "fieldGoalPct"]);
    }

    #[test]
    fn a_bad_entry_is_skipped_and_the_rest_stays() {
        for bad in [
            "null",
            "7",
            "-7",
            "1.5",
            "true",
            "\"rebounds\"",
            "[]",
            "[[1],{\"a\":2}]",
            "{}",
            r#"{"name":"rebounds","displayValue":31}"#,
            r#"{"name":"rebounds","displayValue":null}"#,
            r#"{"name":["rebounds"],"displayValue":"31"}"#,
            r#"{"name":{"rebounds":1},"displayValue":"31"}"#,
            r#"{"name":"rebounds"}"#,
            r#"{"displayValue":"31"}"#,
            r#"{"name":"reb\u006funds","displayValue":"3\u0031"}"#,
        ] {
            let good = r#"{"name":"assists","displayValue":"12"}"#;
            let read = both(&format!(r#"{{"statistics":[{bad},{good}]}}"#)).unwrap();
            assert_eq!(read.last().unwrap().display_value, "12", "{bad}");
        }
    }

    #[test]
    fn only_a_list_or_null_is_accepted() {
        assert_eq!(both(r#"{"statistics":null}"#), Some(vec![]));
        assert_eq!(both("{}"), Some(vec![]));
        for body in [
            r#"{"statistics":{}}"#,
            r#"{"statistics":"x"}"#,
            r#"{"statistics":3}"#,
        ] {
            assert_eq!(both(body), None);
        }
    }
}
