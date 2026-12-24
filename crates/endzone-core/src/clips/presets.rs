//! The channels EndZone knows by name (ez-028). The first ones are a new install's list; the
//! rest are offered in Settings. They are plain seeds: the user can rename, turn off or remove
//! any of them.
//!
//! Every channel here was checked on 2026-12-24 to have a public feed and to let its videos play
//! in the official embed. The NFL's own channel is left out for that reason: it refuses to play
//! outside YouTube. The browser preview has a copy of this table in `src/lib/clipSources.ts`; a
//! test there compares the two.

use crate::model::Sport;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClipPreset {
    /// Channel id.
    pub id: &'static str,
    pub label: &'static str,
    /// `None`: more than one sport.
    pub sport: Option<Sport>,
    /// On a new install's list.
    pub starts_on: bool,
}

const fn starts(id: &'static str, label: &'static str, sport: Sport) -> ClipPreset {
    ClipPreset {
        id,
        label,
        sport: Some(sport),
        starts_on: true,
    }
}

const fn offered(id: &'static str, label: &'static str, sport: Option<Sport>) -> ClipPreset {
    ClipPreset {
        id,
        label,
        sport,
        starts_on: false,
    }
}

#[rustfmt::skip]
pub const CLIP_PRESETS: &[ClipPreset] = &[
    starts("UCzRWWsFjqHk1an4OnVPsl9g", "ESPN College Football", Sport::CollegeFootball),
    starts("UCXn8eue3paGXJyI5UDQIyWg", "NFL on NBC", Sport::ProFootball),
    starts("UCof87GfHWnB9ycCDuzCPclQ", "FOX College Hoops", Sport::CollegeBasketball),
    starts("UCWJ2lWNubArHWmf3FIHbfcQ", "NBA", Sport::Basketball),
    starts("UCqFMzb-4AUf6WAIbl132QKA", "NHL", Sport::Hockey),
    starts("UCoLrcjPV5PbUrUyXq5mjc_A", "MLB", Sport::Baseball),
    starts("UCG5qGWdu8nIRZqJ_GgDwQ-w", "Premier League", Sport::Soccer),
    offered("UCqZQlzSHbVJrwrn5XvzrzcA", "NBC Sports", None),
    offered("UCja8sZ2T4ylIqjggA1Zuukg", "CBS Sports", None),
    offered("UCiWLfSweyRNmLpgEHekhoAg", "ESPN", None),
    offered("UCwNqHDsnBCKT-olwJwIFyfg", "FOX Sports", None),
    offered("UCET00YnetHT7tOpu12v8jxg", "CBS Sports Golazo", Some(Sport::Soccer)),
    offered("UCKjEtnnXEHsXE9IvCb92V7g", "March Madness", Some(Sport::CollegeBasketball)),
];

pub fn preset(id: &str) -> Option<&'static ClipPreset> {
    CLIP_PRESETS.iter().find(|p| p.id == id)
}
