//! What a playoff bracket is read from (ez-091): standings, the college football ranking, the
//! college basketball projected field, and the scoreboards of the postseason. The addresses and
//! what was checked are in `docs/ESPN_DATA.md`. ADR-021, see
//! docs/adrs/021-playoffs-for-every-sport.md.
//!
//! The formats are those of one league each, so a typed scoreboard path does not change them.

use super::{
    lenient_f64_opt, lenient_string, lenient_u8, skip_bad, team_from, EspnTeam, BASEBALL_PATH,
    COLLEGE_BASKETBALL_PATH, COLLEGE_PATH, HOCKEY_PATH, PRO_BASKETBALL_PATH, PRO_FOOTBALL_PATH,
};
use crate::data::parse::parse_iso8601_ms;
use crate::data::DataError;
use crate::model::Sport;
use crate::playoffs::{PartKind, PlayoffRead, SeasonPart, SeedRow, SeedSheet, SeedSource};
use serde::Deserialize;

/// The division of the scoreboard that has only the men's national tournament.
const TOURNAMENT_GROUP: &str = "100";
/// The projected field has 76 teams, and the index is sorted by it.
const INDEX_TEAMS: u8 = 80;

pub(super) fn league_path(sport: Sport) -> Option<&'static str> {
    Some(match sport {
        Sport::CollegeFootball => COLLEGE_PATH,
        Sport::ProFootball => PRO_FOOTBALL_PATH,
        Sport::Basketball => PRO_BASKETBALL_PATH,
        Sport::Hockey => HOCKEY_PATH,
        Sport::Baseball => BASEBALL_PATH,
        Sport::CollegeBasketball => COLLEGE_BASKETBALL_PATH,
        // A league table, and cards of separate bouts: neither has a bracket.
        Sport::Soccer | Sport::Mma => return None,
    })
}

/// The address of everything but [`PlayoffRead::Place`], which is on another host. `site` is the
/// root of the scoreboards, ".../apis/site/v2/sports".
pub(super) fn address(site: &str, sport: Sport, read: &PlayoffRead) -> Option<String> {
    let path = league_path(sport)?;
    let apis = site.strip_suffix("/site/v2/sports")?;
    let board = format!("{site}/{path}/scoreboard?limit=300&dates=");
    let groups = match sport {
        Sport::CollegeBasketball => format!("&groups={TOURNAMENT_GROUP}"),
        _ => String::new(),
    };
    Some(match read {
        PlayoffRead::Seeds(season) => match sport {
            Sport::CollegeFootball => format!("{site}/{path}/rankings"),
            Sport::CollegeBasketball => format!(
                "{apis}/fitt/v3/sports/{path}/powerindex?region=us&lang=en&limit={INDEX_TEAMS}&sort=resume.projectedtournamentorder:asc"
            ),
            _ => {
                let of = season.map_or_else(String::new, |y| format!("&season={y}"));
                format!("{apis}/v2/sports/{path}/standings?level=3{of}")
            }
        },
        PlayoffRead::Week { season, week } => format!("{board}{season}&seasontype=3&week={week}"),
        PlayoffRead::Day(y, m, d) => format!("{board}{y:04}{m:02}{d:02}{groups}"),
        PlayoffRead::Month(y, m) => format!("{board}{y:04}{m:02}{groups}"),
        PlayoffRead::Place(_) => return None,
    })
}

pub(super) fn seeds(sport: Sport, body: &str) -> Result<SeedSheet, DataError> {
    match sport {
        Sport::CollegeFootball => ranking(body),
        Sport::CollegeBasketball => projected_field(body),
        _ => standings(body),
    }
}

/// A kind of season as the feed numbers it. The play-in is the NBA's.
fn kind_of(id: u8) -> Option<PartKind> {
    Some(match id {
        1 => PartKind::Preseason,
        2 => PartKind::Regular,
        3 => PartKind::Postseason,
        4 => PartKind::OffSeason,
        5 => PartKind::PlayIn,
        _ => return None,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Part {
    #[serde(default, deserialize_with = "lenient_u8")]
    id: Option<u8>,
    #[serde(default)]
    start_date: String,
    #[serde(default)]
    end_date: String,
}

impl Part {
    fn of(&self, season: u16, name: &str) -> Option<SeasonPart> {
        Some(SeasonPart {
            season,
            name: name.to_string(),
            kind: kind_of(self.id?)?,
            starts: parse_iso8601_ms(&self.start_date)?,
            ends: parse_iso8601_ms(&self.end_date)?,
        })
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Season {
    year: u16,
    #[serde(default)]
    display_name: String,
    #[serde(default, deserialize_with = "skip_bad")]
    types: Vec<Part>,
}

#[derive(Debug, Deserialize)]
struct Standings {
    #[serde(default, deserialize_with = "skip_bad")]
    children: Vec<Group>,
    #[serde(default, deserialize_with = "skip_bad")]
    seasons: Vec<Season>,
}

/// A conference or league with its divisions, or a division with its teams.
#[derive(Debug, Deserialize)]
struct Group {
    #[serde(default)]
    name: String,
    #[serde(default)]
    abbreviation: String,
    #[serde(default, deserialize_with = "skip_bad")]
    children: Vec<Group>,
    #[serde(default)]
    standings: Option<Table>,
}

#[derive(Debug, Deserialize)]
struct Table {
    season: u16,
    #[serde(default, deserialize_with = "skip_bad")]
    entries: Vec<Entry>,
}

#[derive(Debug, Deserialize)]
struct Entry {
    team: EspnTeam,
    #[serde(default, deserialize_with = "skip_bad")]
    stats: Vec<Stat>,
}

#[derive(Debug, Deserialize)]
struct Stat {
    #[serde(default)]
    name: String,
    #[serde(default, deserialize_with = "lenient_f64_opt")]
    value: Option<f64>,
}

impl Entry {
    fn stat(&self, name: &str) -> Option<u16> {
        let stat = self.stats.iter().find(|s| s.name == name)?;
        stat.value
            .filter(|v| (0.0..f64::from(u16::MAX)).contains(v))
            .map(|v| v as u16)
    }

    fn games(&self) -> u16 {
        self.stat("gamesPlayed").unwrap_or_else(|| {
            ["wins", "losses", "ties", "otLosses"]
                .iter()
                .filter_map(|name| self.stat(name))
                .sum()
        })
    }
}

/// The standings by division. They say nothing of when they were worked out.
fn standings(body: &str) -> Result<SeedSheet, DataError> {
    let sheet: Standings = serde_json::from_str(body).map_err(DataError::json("standings"))?;
    let mut season = None;
    let mut rows = Vec::new();
    for group in &sheet.children {
        for division in &group.children {
            let Some(table) = &division.standings else {
                continue;
            };
            season.get_or_insert(table.season);
            for entry in &table.entries {
                let rank = entry.stat("playoffSeed").and_then(|n| u8::try_from(n).ok());
                rows.push(SeedRow {
                    team: team_from(&entry.team, None),
                    group: group.abbreviation.clone(),
                    division: division.name.clone(),
                    rank: rank.filter(|n| *n > 0).unwrap_or(u8::MAX),
                    line: None,
                    games: entry.games(),
                });
            }
        }
    }
    let season = season.ok_or_else(|| DataError::Shape("no standings".into()))?;
    let calendar = sheet
        .seasons
        .iter()
        .flat_map(|s| s.types.iter().filter_map(|t| t.of(s.year, &s.display_name)))
        .collect();
    Ok(SeedSheet {
        season,
        calendar,
        updated: None,
        from: SeedSource::Standings,
        rows,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rankings {
    requested_season: Season,
    #[serde(default, deserialize_with = "skip_bad")]
    rankings: Vec<Ranking>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ranking {
    #[serde(default, rename = "type")]
    kind: String,
    #[serde(default)]
    last_updated: String,
    #[serde(default, deserialize_with = "skip_bad")]
    ranks: Vec<Ranked>,
}

#[derive(Debug, Deserialize)]
struct Ranked {
    current: u8,
    team: RankedTeam,
}

#[derive(Debug, Deserialize)]
struct RankedTeam {
    #[serde(flatten)]
    team: EspnTeam,
    #[serde(default)]
    groups: Option<Conference>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Conference {
    #[serde(default)]
    short_name: String,
}

/// The committee's ranking, or the writers' poll until the committee has one for this season.
fn ranking(body: &str) -> Result<SeedSheet, DataError> {
    let all: Rankings = serde_json::from_str(body).map_err(DataError::json("rankings"))?;
    let season = all.requested_season.year;
    let day = |year: u16, day: &str| parse_iso8601_ms(&format!("{year:04}-{day}T00:00Z"));
    // The feed has the season's year here and no dates. These hold for every season of the
    // twelve-team playoff: games from the end of August, the teams set on the first Sunday of
    // December, the final in the second half of January.
    let dates = [
        (
            PartKind::Regular,
            day(season, "08-25"),
            day(season, "12-09"),
        ),
        (
            PartKind::Postseason,
            day(season, "12-09"),
            day(season + 1, "02-01"),
        ),
        (
            PartKind::OffSeason,
            day(season + 1, "02-01"),
            day(season + 1, "08-01"),
        ),
    ];
    let calendar: Vec<SeasonPart> = dates
        .into_iter()
        .filter_map(|(kind, starts, ends)| {
            Some(SeasonPart {
                season,
                name: season.to_string(),
                kind,
                starts: starts?,
                ends: ends?,
            })
        })
        .collect();
    let this_year = day(season, "07-01").unwrap_or(0);
    let of = |kind: &str| {
        all.rankings.iter().find_map(|r| {
            let at = parse_iso8601_ms(&r.last_updated)?;
            (r.kind == kind && at >= this_year && !r.ranks.is_empty()).then_some((r, at))
        })
    };
    let (found, from) = match of("cfp") {
        Some(committee) => (Some(committee), SeedSource::Committee),
        None => (of("ap"), SeedSource::Poll),
    };
    let rows = found
        .iter()
        .flat_map(|(r, _)| &r.ranks)
        .map(|r| SeedRow {
            team: team_from(&r.team.team, None),
            group: r
                .team
                .groups
                .as_ref()
                .map(|g| g.short_name.clone())
                .unwrap_or_default(),
            division: String::new(),
            rank: r.current,
            line: None,
            games: 1,
        })
        .collect();
    Ok(SeedSheet {
        season,
        calendar,
        updated: found.map(|(_, at)| at),
        from,
        rows,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Index {
    current_season: CurrentSeason,
    #[serde(default)]
    last_updated: String,
    #[serde(default, deserialize_with = "skip_bad")]
    categories: Vec<Category>,
    #[serde(default, deserialize_with = "skip_bad")]
    teams: Vec<IndexTeam>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CurrentSeason {
    year: u16,
    #[serde(default)]
    display_name: String,
    #[serde(rename = "type")]
    part: Part,
}

/// The names of a category's numbers, or the numbers of one team in the same order.
#[derive(Debug, Deserialize)]
struct Category {
    #[serde(default, deserialize_with = "lenient_string")]
    name: Option<String>,
    #[serde(default)]
    names: Vec<String>,
    #[serde(default)]
    values: Vec<Option<f64>>,
}

#[derive(Debug, Deserialize)]
struct IndexTeam {
    team: EspnTeam,
    #[serde(default, deserialize_with = "skip_bad")]
    categories: Vec<Category>,
}

/// The feed's own projection of the tournament field. The standings of some thirty conferences
/// cannot say whom a committee invites.
fn projected_field(body: &str) -> Result<SeedSheet, DataError> {
    const RESUME: Option<&str> = Some("resume");
    let index: Index = serde_json::from_str(body).map_err(DataError::json("power index"))?;
    let resume = index
        .categories
        .iter()
        .find(|c| c.name.as_deref() == RESUME);
    let place = |name: &str| resume?.names.iter().position(|n| n == name);
    let (Some(line), Some(order)) = (
        place("projectedtournamentseed"),
        place("projectedtournamentorder"),
    ) else {
        return Err(DataError::Shape("no projected field".into()));
    };
    let rows = index
        .teams
        .iter()
        .filter_map(|t| {
            let of = t.categories.iter().find(|c| c.name.as_deref() == RESUME)?;
            let number = |at: usize| {
                let n = (*of.values.get(at)?)?;
                (1.0..=255.0).contains(&n).then_some(n as u8)
            };
            Some(SeedRow {
                team: team_from(&t.team, None),
                group: String::new(),
                division: String::new(),
                rank: number(order)?,
                line: Some(number(line)?),
                games: 1,
            })
        })
        .collect();
    let now = &index.current_season;
    Ok(SeedSheet {
        season: now.year,
        calendar: now
            .part
            .of(now.year, &now.display_name)
            .into_iter()
            .collect(),
        updated: parse_iso8601_ms(&index.last_updated),
        from: SeedSource::ProjectedField,
        rows,
    })
}

#[cfg(test)]
mod tests {
    use super::super::EspnAdapter;
    use super::*;
    use crate::data::DataAdapter;

    const APIS: &str = "https://site.web.api.espn.com/apis";

    #[test]
    fn the_addresses_are_those_that_were_checked() {
        let adapter = EspnAdapter::new(true)
            .with_sport_paths([(Sport::Basketball, "basketball/other-league".into())]);
        let url = |sport, read| adapter.playoff_request(sport, &read).map(|r| r.url);
        let week = PlayoffRead::Week {
            season: 2025,
            week: 5,
        };
        for (sport, read, want) in [
            (
                Sport::ProFootball,
                PlayoffRead::Seeds(None),
                "v2/sports/football/nfl/standings?level=3",
            ),
            (
                Sport::Hockey,
                PlayoffRead::Seeds(Some(2026)),
                "v2/sports/hockey/nhl/standings?level=3&season=2026",
            ),
            // The format is the NBA's, whatever board the user typed for basketball.
            (
                Sport::Basketball,
                PlayoffRead::Day(2026, 4, 9),
                "site/v2/sports/basketball/nba/scoreboard?limit=300&dates=20260409",
            ),
            (
                Sport::ProFootball,
                week,
                "site/v2/sports/football/nfl/scoreboard?limit=300&dates=2025&seasontype=3&week=5",
            ),
            (
                Sport::CollegeFootball,
                PlayoffRead::Seeds(None),
                "site/v2/sports/football/college-football/rankings",
            ),
            (
                Sport::CollegeBasketball,
                PlayoffRead::Month(2026, 3),
                "site/v2/sports/basketball/mens-college-basketball/scoreboard?limit=300&dates=202603&groups=100",
            ),
            (
                Sport::CollegeBasketball,
                PlayoffRead::Seeds(None),
                "fitt/v3/sports/basketball/mens-college-basketball/powerindex?region=us&lang=en&limit=80&sort=resume.projectedtournamentorder:asc",
            ),
        ] {
            assert_eq!(url(sport, read), Some(format!("{APIS}/{want}")));
        }
        assert_eq!(
            url(Sport::CollegeBasketball, PlayoffRead::Place("401 1".into())).unwrap(),
            "https://sports.core.api.espn.com/v2/sports/basketball/leagues/mens-college-basketball/events/401%201/competitions/401%201"
        );
        // No bracket, and no request.
        for sport in [Sport::Soccer, Sport::Mma] {
            assert_eq!(url(sport, PlayoffRead::Seeds(None)), None);
        }
        let moved = EspnAdapter::new(true).with_base_url("https://example.org/feed");
        assert_eq!(
            moved.playoff_request(Sport::Hockey, &PlayoffRead::Seeds(None)),
            None
        );
    }

    #[test]
    fn a_body_with_bad_parts_keeps_the_rest_and_a_wrong_one_is_an_error() {
        for sport in [
            Sport::ProFootball,
            Sport::CollegeFootball,
            Sport::CollegeBasketball,
        ] {
            for body in ["", "<html>", "{}", "[]", r#"{"children":null}"#] {
                assert!(seeds(sport, body).is_err(), "{sport:?} {body}");
            }
        }
        let sheet = seeds(
            Sport::Hockey,
            r#"{"seasons":[{"year":2027,"displayName":"2026-27","types":[
                {"id":"2","startDate":"2026-10-01T07:00Z","endDate":"2027-04-11T06:59Z"},
                {"id":"9","startDate":"2026-10-01T07:00Z","endDate":"2027-04-11T06:59Z"},
                {"id":3,"startDate":"soon","endDate":"2027-04-11T06:59Z"}]}, {"year":"x"}],
              "children":[{"name":"Eastern Conference","abbreviation":"East","children":[
                {"name":"Harbor Division","standings":{"season":2027,"entries":[
                  {"team":{"id":"1","abbreviation":"LKS","displayName":"Lakeshire Gulls"},
                   "stats":[{"name":"playoffSeed","value":"3"},{"name":"wins","value":9},{"name":"losses","value":2},{"name":"otLosses","value":1},{"name":"wins"}, 7]},
                  {"team":null,"stats":[]},
                  {"team":{"id":"2","abbreviation":"IWS"}}]}}]}]}"#,
        )
        .unwrap();
        assert_eq!((sheet.season, sheet.calendar.len()), (2027, 1));
        assert_eq!(sheet.calendar[0].name, "2026-27");
        let [a, b] = &sheet.rows[..] else {
            panic!("{:?}", sheet.rows);
        };
        assert_eq!(
            (a.team.name.as_str(), a.rank, a.games),
            ("Lakeshire Gulls", 3, 12)
        );
        assert_eq!(
            (a.group.as_str(), a.division.as_str()),
            ("East", "Harbor Division")
        );
        assert_eq!(
            (b.rank, b.games),
            (u8::MAX, 0),
            "no seed is not the first seed"
        );
    }

    #[test]
    fn a_ranking_names_its_teams_and_their_conference() {
        let sheet = seeds(
            Sport::CollegeFootball,
            include_str!(
                "../../../fixtures/espn/recorded/playoffs/college-football-rankings-2026.json"
            ),
        )
        .unwrap();
        let first = &sheet.rows[0];
        assert_eq!(first.team.name, "Georgia Bulldogs");
        assert_eq!((first.group.as_str(), first.rank), ("SEC", 1));
        assert!(first.team.logo.as_deref().unwrap().contains("500-dark"));
        assert_eq!((sheet.rows.len(), sheet.from), (25, SeedSource::Committee));
    }
}
