# What the ESPN scoreboard actually sends

Checked on 2026-12-06, about 17:20–17:40 UTC, against the host the adapter uses
(`https://site.web.api.espn.com`). `site.api.espn.com` answers 403 to a lot of non-browser
clients, so it was not used. No key is required and none was sent. Tests do not call this host.
The trimmed responses that the parser tests read are in
`crates/endzone-core/fixtures/espn/recorded/`.

The adapter is still opt-in and off by default, labelled personal use only.

## Boards

The favorites list turns on one board per sport. With no favorites, every board below is polled.
Each path is built in (the slug the scoreboard header returned for that league id). A path typed
in Settings replaces that sport's built-in path. Learning a path is only for a board whose
built-in path a test has turned off.

| Sport | League id | Path the header returned | Query |
|---|---|---|---|
| College football | 23 | `football/college-football` (fixed) | `groups=80&limit=300`, no date. Group 80 is the top division. |
| Pro football | 28 | `football/nfl` | `limit=300`, no date (a week board). |
| College basketball | 41 | `basketball/mens-college-basketball` | `groups=50&dates=YYYYMMDD&limit=300` |
| Pro basketball | 46 | `basketball/nba` | `dates=YYYYMMDD&limit=300` |
| Hockey | 90 | `hockey/nhl` | `dates=YYYYMMDD&limit=300` |
| Soccer | 700 | `soccer/eng.1` | `dates=YYYYMMDD&limit=300` |
| Baseball | 10 | `baseball/mlb` | `dates=YYYYMMDD&limit=300` |

`?sport=basketball` on the header returns 400. Football and basketball share the default header.
Soccer and hockey need `?sport=soccer` and `?sport=hockey`.

### A game that passes midnight

`dates` is the machine's local date. From local midnight the app asks for the new date, and a game
that started before it is only on the old one. So each scoreboard round also asks the dated boards
(not football) for the previous date until 06:00 local. After 06:00 it asks a sport's old board only
while that board has a game on, or once when a game the app was following is missing from today's
board (the app was asleep at 06:00). Only games still to finish, and games already on the slate, are
taken from it: last night's finals do not fill an app opened after midnight (ez-024). That ESPN
groups a date by US Eastern time is not confirmed; nothing here depends on it.

### College basketball asks for the division

Group 50 is "NCAA Division I" (the 2026-27 regular season's group record). Group 51 is
"Non-NCAA Division I" and is not requested. The parent group is 52.

On this date the board with no group was **4 games**, and each one involved a top-25 team
(`curatedRank.current` 1–25; the other side was 99). The same day with `groups=50` was **41
games**, 4 of them involving a top-25 team. The Live page already has a Top 25 chip, so the
board should be the division and the chip does the short list. The scoreboard query for college
basketball now sends `groups=50`.

### Soccer stays on one winter league

League 700 is the first soccer league on the header, `eng.1`, abbreviation "Premier League".
It was in progress that afternoon (halftime and full time). The same window also had a first
half (league 770, `usa.1`), a second half (`fra.1`), extra time (the English FA Cup) and a
postponed match (Eredivisie). The app still follows one board per sport. 700 is the right
single winter board. Following several leagues at once is an open product question
(`docs/OPEN_QUESTIONS.md`). A typed path replaces 700.

## Shared scoreboard shape

`GET {root}/{path}/scoreboard` returns `events[]`. Each event has one competition. The parser
reads these and ignores the rest.

| Field | What arrived | What we use |
|---|---|---|
| `status.type` | `id`, `name`, `state` (`pre` / `in` / `post`), `detail`, `shortDetail`, `completed` | Status. A called-off word (`postponed`, `canceled`, `cancelled`, `abandoned`, `forfeit`) is checked **before** `state == post`, so a postponed match is not a final. |
| `status.period` | 1-based. Null before kickoff and on a postponement. | Period. Soccer periods 3–4 are extra time; 5 and above are the shootout. |
| `status.displayClock` | `"10:09"`, `"18'"`, `"45'+2'"`, `"90'+4'"`, `"103'"`, `"0'"`. The apostrophe is ASCII `0x27`. | Preferred clock. A value with a colon is minutes:seconds left. A soccer minute is seconds played. |
| `status.clock` | Seconds. Soccer counts up (1080 at 18', 2700 at HT, 3420 at 57', 5400 at FT, 6180 at 103'). College basketball counts down (609 at 10:09). | Fallback when `displayClock` has no colon (a shot clock such as `45.3` is not a minute). Stored as **seconds left in the period**. |
| Scores | Competitor `score` strings | Away and home scores. |
| `curatedRank.current` | On the competitor, not the team. 1–25, or 99. | 1–25 kept. 99 and a missing rank become no rank. The Live Top 25 chip uses this. Hockey sent 99 too. |
| `team.logo`, `team.logoDark` | Both https URLs on the scoreboard. `logos[]` was absent there. | `logoDark` first, then a `logos[]` entry with rel `dark`, then `logo`. A summary header's `logos[]` (rel `full`/`dark`) is not what this parser reads. |
| `team.id`, abbreviation, display name, color | Present | Team identity and the monogram fallback colors. |
| `team.conferenceId` | A number as a string (`"23"`). Not a name. | Not used. Conference chips stay empty for these US boards. Names live on a groups request the app does not make. |
| `leagues[0].abbreviation` | Present on every board. | Every board: the game's `league`, the name on Home's league chips and sections (a name in code is only the fallback when a feed sends none). Soccer also: both teams' conference becomes that abbreviation ("Premier League", "MLS", "Ligue 1", "English FA Cup", "Eredivisie"), so the conference chip can filter a typed soccer board. |
| `broadcasts[].names` | e.g. `["CBS"]`, `["SEC Network"]` | Broadcast labels. `geoBroadcasts` is a parallel list and is not read. |
| `situation` | See each sport. | Down, distance, yards to go, red zone, possession team id, and `lastPlay.probability.homeWinPercentage` (0–1) when those keys exist. |
| `competitions[].odds` | Often present: provider name, `details`, `spread`, `overUnder`, moneylines. Sometimes `[null]`. | The first usable row fills `Game.pregame` for the Upset alert. `spread` is the home point spread (negative = home favoured) and is kept for football and basketball captions. A moneyline (structured, or a `details` token with \|n\| ≥ 100) sets the win probability and is devigged when both sides have one. A null or unreadable row leaves no favorite. |
| `season.type` | US sports: number 2 regular, 3 postseason. Soccer: a season id such as 14308, not 2 or 3. | 2 and 3, plus 1 for preseason (ez-019; no recorded board has one yet). Soccer stays unset, so playoff stakes do not apply to a cup. |
| `season.year` | 2026 for football, 2027 for the 2026-27 college basketball season. | Not used to build the request. |
| `competitions[].details[]` | Soccer events (cards, goals). | Yellow and red flags, with the team id. Not read for other sports. |
| `competitors[].statistics[]` | `name` + `displayValue`. | A short list, and only once the game has started and has not been postponed. See below. |
| `competitors[].hits` / `errors` | Baseball. | Hits and errors. |
| Notes | A headline such as "World Series - Game 2". A conference title game has one too ("Edward Jones Big 12 Championship"), with season type 2. | A doubleheader number only when two games share the same two teams. One series note does not set it. The first headline is also kept as `Game.note`: on a postseason game, the top-game ranking looks for the title round in it (ADR-017). |

`timeValid` sits on the competition and is often missing on the event. Only an explicit `false`
blanks the start time.

## Status names seen

| Sport | Name | Id | State | What the parser does |
|---|---|---|---|---|
| College basketball | `STATUS_IN_PROGRESS` | 2 | in | In progress. Detail was `"10:09 - 1st Half"` (three games, all 1st half). Clock label `1st half 10:09`. |
| College basketball | `STATUS_SCHEDULED` | 1 | pre | Scheduled. Period null. |
| College basketball | `STATUS_FINAL` | 3 | post | Final. Detail `Final` (period 2), `Final/OT` (3), `Final/2OT` (4), `Final/3OT` (5) on the previous day (121 games). Clock label is `FINAL`; the OT count stays in the period. |
| Soccer | `STATUS_FIRST_HALF` | 25 | in | In progress, period 1. `18'` → 18:00 left of the 45:00. |
| Soccer | `STATUS_HALFTIME` | 23 | in | Halftime. Period 1, clock 2700, display `45'+2'`. Label `HALF`. The stoppage on that display is not kept (stoppage is stored only while the match is in progress). |
| Soccer | `STATUS_SECOND_HALF` | 26 | in | In progress, period 2. `57'` → 33:00 left of the second 45:00. |
| Soccer | `STATUS_OVERTIME` | 24 | in | Extra time, period 3. `103'` → 2:00 left of the first 15:00 extra-time half. |
| Soccer | `STATUS_FULL_TIME` | 28 | post | Final, because the name contains `full_time` and the state is post. Display `90'+4'` is not kept as stoppage. |
| Soccer | `STATUS_POSTPONED` | 6 | **post** | Postponed, not final. Label `PPD`. |
| Soccer | `STATUS_SCHEDULED` | 1 | pre | Scheduled. Display `0'`. |
| Pro football, hockey, baseball | `STATUS_SCHEDULED` / `STATUS_FINAL` | 1 / 3 | pre / post | Same as college football. Hockey `Final/OT` was period 4. College football `Final/OT` was period 5. |

Not on any board this window, so the loose text matchers stay and are still covered by the
synthetic fixtures: soccer shootout / penalties, the pause before extra time, abandoned;
college basketball halftime and end of a period. A media-timeout flag was not on the basketball
board either.

## Per sport

### College basketball

In progress, the only `situation` key was `lastPlay`: text, a team id, a type, and
`probability.homeWinPercentage` (0.996, 0.904, 0.935 on the three live games). No possession,
no down, no shot clock.

That means:

- Win probability is real and the director can use it.
- The last-shot trigger needs a possession. It does not fire from this board.
- The safe-lead rule's ball adjustment is 0 when possession is missing. The margin and the
  clock still apply.
- The situation bar used to print the away team's "ball" whenever possession was null. It now
  prints a ball only when the feed names a side.
- Media timeouts stay the slate cue (clock passes a mark, then stands still). The official
  marks are unchanged. The summary's `format.regulation.clock` was 1200 and overtime 300, which
  matches the 20:00 halves and 5:00 overtime already in `Sport`.

Team statistics on a live game are the game's line, not a season line: field-goal percentage,
three-pointers made and attempted, rebounds, assists, free-throw percentage. `avgRebounds` and
`avgPoints` duplicated that line and are ignored. A scheduled game's statistics were season
totals (rebounds in the hundreds) and are dropped, so the stats panel says the feed has not
sent them yet rather than showing a season line as a box score. The story's stat line is the
first row, field-goal percentage.

Rank, dark logo, broadcast and season type (regular) parsed. Conference stays empty.

### Pro basketball

Sunday's board was all scheduled (evening tip). Saturday's finals used the **same statistic
names** as college basketball, and the points line matched the score, so they are the game's
line. Those rows now fill the stats panel for pro basketball too. A scheduled game is still
blanked. No in-progress situation was available to check possession or a shot clock.

### Soccer

`situation` was null on every match checked, including ones in progress. No win probability on
the scoreboard.

Statistics, once the match is in progress, match the rows the parser already mapped:
possession, total shots, shots on target, corners, fouls. Yellow cards are counted from
`details[]` (`yellowCard: true`, `redCard: false`) and added as a row. Red cards
(`redCard: true`, and on this day `yellowCard: false` — a straight red, not a second yellow)
are on the soccer detail only, not a stat row. A second yellow that sets both flags was not
seen; the parser counts that event as a red only. A postponed match's statistics were zeros
and are now dropped with the scheduled ones.

Cards seen, away then home: halftime 1–2 yellow; full time 3–2 yellow and 0–1 red; extra time
2–4 yellow and 1–0 red; first half 1–0 yellow.

The clock label is the minute (`18'`, `57'`, `103'`). Halftime and full time use `HALF` and
`FINAL`. The league abbreviation becomes the conference chip.

### College football and pro football

The college week was 9 finals and 1 final in overtime (period 5). Pro football was 13 scheduled
(1:00, 4:05, 4:25, Sunday night, Monday night) and 1 final. `situation` was null on all of
them, so down, distance, red zone and possession were not re-checked live. The parser still
reads those keys; the synthetic scoreboard covers them. Broadcasts and odds were present on
the scheduled pro games. Odds fill the pregame favorite.

### Hockey

Sunday's board was all scheduled. Saturday was 10 finals (period 3) and 2 finals in overtime
(period 4). Statistics mix a game line with a season line (`saves`, `savePct`, `goals`,
`ytdGoals`, `assists`, `points`). There was no power play, empty net or shots-on-goal count.
Those rows are not shown. Strength stays the stub in `docs/OPEN_QUESTIONS.md`, so the
power-play trigger does not fire.

### Baseball

Sunday's board was empty (off-season). The 2026-10-24 sample is a final with hits, errors and
a score, and a note "World Series - Game 2". One game on the board, so it is not a doubleheader.
`situation` was empty.

## Summaries

`GET {root}/{path}/summary?event={id}` is polled for football with the plays, and the same body
now also fills `GameDetail` (box score, leaders, scoring plays, venue, matchup). For any other game
it is fetched only while that game's page or stats panel is open (`game_detail` lease: 10 minutes
before the start, then 60 s desktop, 120 s phone on Wi-Fi, 180 s on mobile data in the foreground).

| Sport | Shape | Win probability | Used |
|---|---|---|---|
| College and pro football | `drives.previous[].plays[]` plus `winprobability[]` of `homeWinPercentage`, `tiePercentage`, `playId` | Present on the finals (197 and 178 plays) | Yes. The play's period, clock, type text, start down / distance / yards to the end zone, and the start team id match `SummaryPlay`. The header competitor `id` is the team id. |
| College basketball | Flat `plays[]` (113), not drives. `winprobability` present. | Present | Detail only, on demand (box score, leaders; runs derived from scoring entries of `plays[]`). |
| Soccer | `keyEvents`, commentary, box score, details. No `winprobability` key. | Absent | Detail only, on demand (box score, leaders; goals from `keyEvents`). |
| Pro basketball | `predictor`. `winprobability` was an empty list on a scheduled game. | Empty that day | Detail only, on demand (box score, leaders; runs derived from scoring entries of `plays[]`). |
| Hockey | No `winprobability` key. | Absent | Detail only, on demand (goals with strength from `plays[]`; goalie saves). |

Keys `detail.rs` reads, confirmed against the trimmed fixtures recorded on 2026-12-10
(`summary-detail-college-football.json` 7 363 bytes, `summary-detail-pro-basketball.json`
41 738 bytes, `summary-detail-hockey.json` 5 789 bytes; each under 60 KB):

| Sport | Box score | Leaders | Timeline |
|---|---|---|---|
| Football | `totalYards`, `netPassingYards`, `rushingYards`, `firstDowns`, `thirdDownEff`, `fourthDownEff`, `turnovers` (lower), `totalPenaltiesYards` (lower), `possessionTime`. No sacks row | passing, rushing, receiving | `scoringPlays` |
| Basketball | `fieldGoalPct`, `threePointFieldGoalsMade-threePointFieldGoalsAttempted`, `freeThrowsMade-freeThrowsAttempted`, `totalRebounds`, `assists`, `turnovers` (lower), `steals`, `blocks`, `pointsInPaint`, `fastBreakPoints` | points, rebounds, assists | runs derived from scoring plays (8 or more, at most 2 against) |
| Hockey | `shotsTotal`, power play as goals/opportunities, `faceoffPercent`, `hits`, `blockedShots`, `giveaways` (lower), `takeaways` | points, goals, assists, plus saves from the goalies block | goals, strength Even / PP / SH |

### Before the start (ez-023)

Probed 2026-12-23 with plain GETs. The fixtures `pregame-*.json`, `scoreboard-pregame.json`,
`final-soccer.json` and `final-baseball.json` are synthetic: the shapes below with placeholder teams,
people and numbers. `matchup.rs` reads them.

| Data | Where | Sports | After the start |
|---|---|---|---|
| Records | Board `competitors[].records[]`, summary header `record[]`. `type` is `total`, `home` and `road` (college boards: `homerecord`, `awayrecord`). Soccer is W-D-L with a `points` row | All. MLB in season | Stays |
| Recent results | `lastFiveGames[].events[]`, oldest first | All | Gone, except soccer |
| Season stats | `boxscore.teams[].statistics` | Football, basketball, hockey, soccer | Becomes this game's |
| Season leaders | `leaders[]` | Football, basketball, hockey, soccer | Becomes this game's |
| Injuries | `injuries[]` | NFL, NBA, NHL, MLB | Stays |
| Betting line | Board `odds[]`, summary `pickcenter[]` | Most games | The board drops it. `pickcenter` stays at the pregame line |
| Weather | Board `weather`, summary `gameInfo.weather` | Football | Stays |
| Series | `seasonseries[]` | NBA, NHL, MLB, soccer | Stays |

- **The same keys mean two things.** Until `status.type.state` leaves `pre`, the box score and the
  leaders are season numbers: a scheduled NBA game has a `fieldGoalPct`. `parse_game_detail` puts them in
  the matchup, never in the box score.
- **What goes away is kept.** The engine keeps the results, season stats and line it read before the
  start. An app opened during the game never had them, so its page has no recent results.
- **Domes send a forecast.** It is shown only when the board's `venue.indoor` is `false`.
- **The sky's word moves.** It is `displayValue` before the start and `conditionId` during the game; the
  other one is then a number.
- **Old results.** One small school's last five games reached back to 2016, so results older than 120
  days before the game are left out.
- **Not checked:** a baseball summary in season. December's had an empty statistics group.

The college basketball summary header has `timeoutsAvailable: false` and, per team, `fouls`
(all zeros, `bonusState: "NONE"`), `timeoutsRemaining: 0` and `possession: false` while the
box score's `fouls` line was 6 and 4 and the scoreboard stats were the live line. Those header
flags were not the game. The box score also uses different statistic names
(`fieldGoalsMade-fieldGoalsAttempted` = `"6-16"`, `totalRebounds`, `fouls`) from the
scoreboard's separate made and attempted counts. The app keeps reading the scoreboard.

## What that means in the UI

| Surface | Live data | Result |
|---|---|---|
| Clock | Real for every sport that was in progress or final | College basketball `1st half 10:09`. Soccer `18'`, `57'`, `103'`, `HALF`, `FINAL`, `PPD`. Finals in overtime still read `FINAL`; the period keeps the OT count. |
| Score, rank, broadcast, dark logo | Present | Shown. Rank 99 is hidden. |
| Conference chip | A number on US boards; a league abbreviation on soccer | Empty for college and pro US sports. Soccer can filter on the league abbreviation. |
| Matchup | See "Before the start" | On the game page and on an upcoming top event. A missing part is left out. |
| Stats panel and the story's stat line | Game lines for college and pro basketball once started, and for soccer once started | Field-goal percentage, threes, rebounds, assists, free throws; possession, shots, on target, corners, fouls, yellow cards. Scheduled, postponed, hockey, football and baseball say the feed has not sent them yet. |
| Situation bar | Football situation was not live. College basketball has no possession. | No down and distance from this day's football. No "ball", shot clock, run or foul row from college basketball. |
| Win probability | On the live college basketball last play, and on football summaries | The director can use the college basketball number. It is not printed as a caption. |
| Odds | On most boards, before the start | The spread, total and prices, with the sportsbook's name, on the game page and on an upcoming top event (ez-023). "Pregame line" once the game starts. |
| Director score | Computed in the core for a tiled game | Shown on the director panel and in the game sheet, with the reason and the factors. The missing college basketball possession means the last-shot factor will not appear for those games. |
