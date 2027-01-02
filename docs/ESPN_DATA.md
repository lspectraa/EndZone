# What the ESPN scoreboard actually sends

Checked on 2026-12-06, about 17:20–17:40 UTC, against the host the adapter uses
(`https://site.web.api.espn.com`). `site.api.espn.com` answers 403 to a lot of non-browser
clients, so it was not used. No key is required and none was sent. Tests do not call this host.
The trimmed responses that the parser tests read are in
`crates/endzone-core/fixtures/espn/recorded/`.

MMA was checked on 2026-12-24, with no card on. What it sends during a card has not been seen yet:
see [MMA](#mma).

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
| MMA: UFC | 3321 | `mma/ufc` | `dates=YYYYMMDD-YYYYMMDD`, a range |
| MMA: PFL | 3347 | `mma/pfl` | `dates=YYYYMMDD-YYYYMMDD`, a range |

`?sport=basketball` on the header returns 400. Football and basketball share the default header.
Soccer and hockey need `?sport=soccer` and `?sport=hockey`.

### A game that passes midnight

`dates` is the machine's local date. From local midnight the app asks for the new date, and a game
that started before it is only on the old one. So each scoreboard round also asks the dated boards
(not football or MMA) for the previous date until 06:00 local. After 06:00 it asks a sport's old board only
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

### MMA has two boards and asks for five weeks

UFC and PFL send the same shape on a board each, and one favorite sport (`mma`) reads both. The app
keeps its notes per board (`model::Board`), so a PFL board that is empty or failing changes nothing
for UFC. A path typed for MMA is dropped, because it does not say which board it replaces.

Cards are one to four weeks apart, so one day is empty most of the time. The range runs from
yesterday, because a card goes past midnight, to 35 days ahead (`mma::card_dates`). On the slate go
the cards that are on, the ones in the next 7 days, each promotion's next one in the range, and one
that ended today. The answer is about 125 KB for UFC, so a board rests for 10 minutes between
reads. From 30 minutes before a card until it is over, the board is read in every round.

## Shared scoreboard shape

`GET {root}/{path}/scoreboard` returns `events[]`. Each event has one competition, except on the two
MMA boards: there an event is a whole card, with a competition for each bout. MMA has a parser of its
own (`data/espn/mma.rs`), and its fields are under [MMA](#mma). For every other sport the parser reads
these and ignores the rest.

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
| `situation.lastPlay.type.text` | Basketball ("JumpShot", "Full Timeout", "Personal Foul"; live boards 2026-12-29) and hockey ("Stoppage", "Face Off", "Shot"; live boards 2026-12-29). | Whether the last play stopped play, so an ordinary cut can wait for a whistle (ez-058, `parse::play_stopped`). Football's down and baseball's count say it on their own. |
| `situation` | See each sport. | Down, distance, yards to go, red zone, possession team id, and `lastPlay.probability.homeWinPercentage` (0–1) when those keys exist. |
| `competitions[].odds` | Often present: provider name, `details`, `spread`, `overUnder`, moneylines. Sometimes `[null]`. | The first usable row fills `Game.pregame` for the Upset alert. `spread` is the home point spread (negative = home favoured) and is kept for football and basketball captions. A moneyline (structured, or a `details` token with \|n\| ≥ 100) sets the win probability and is devigged when both sides have one. A null or unreadable row leaves no favorite. |
| `season.type` | US sports: number 2 regular, 3 postseason. Soccer: a season id such as 14308, not 2 or 3. | 2 and 3, plus 1 for preseason (ez-019; no recorded board has one yet). Soccer stays unset, so playoff stakes do not apply to a cup. |
| `season.year` | 2026 for football, 2027 for the 2026-27 college basketball season. | Not used to build the request. |
| `competitions[].details[]` | Soccer events (cards, goals). MMA sends a bout's plays under the same key. | Yellow and red flags, with the team id. Not read for other sports, except MMA. |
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
| MMA (a bout, and the card) | `STATUS_SCHEDULED` / `STATUS_FINAL` | 1 / 3 | pre / post | Not started, or over. The only two names in any capture. The names expected during a card are under [MMA](#mma). |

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
- The board's clock moves in steps of about 10 s, not every second (sampled every 5 s for four
  minutes on 2026-12-29). A clock that stands still on the board says nothing; the clock on the
  picture does.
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
them, so down, distance, red zone and possession were not re-checked live. On a play list, `wallclock`
is the time of the snap, not of the whistle (six pro games of 2026-12-27: the gap between two
stamps equals the gap on the game clock). The parser still
reads those keys; the synthetic scoreboard covers them. Broadcasts and odds were present on
the scheduled pro games. Odds fill the pregame favorite.

### The College Football Playoff bracket (ez-090)

Checked on 2027-01-01 with plain keyless GETs, during the quarterfinals. **No single address has the bracket.** The board
and one small record for each game have all of it between them.

**The board the app already polls** (`.../college-football/scoreboard?groups=80&limit=300`, no date) had the whole
postseason: 47 games, all 11 playoff games among them, also the ones with no teams yet.

| Field | What arrived | What we use |
|---|---|---|
| `competitions[0].tournamentId` | 98 on the 11 playoff games, absent on other bowls | Which tournament a game is in (`Game.tournament_id`) |
| `notes[0].headline` | "College Football Playoff Quarterfinal at the Rose Bowl Game" | The round, and the bowl after "at the". A game with no `tournamentId` is known by these words |
| `curatedRank.current` | The seed, 1–12, on a playoff team. 99 on a side that is not known | The seed |
| A side that is not known | A team with id `-1` or `-2`, abbreviation `TBD` | An open slot |
| Rounds, pairs, who goes where | **Not there** | |

**The record of a game** has the structure:
`https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/{id}/competitions/{id}`, 5–11 KB,
`max-age` 393–900. `tournamentMatchup` is `{ "id": "99", "roundNumber": 2, "bracketLocation": 1, "winnerAdvancesTo": "103" }`.
On all 33 playoff games of 2024, 2025 and 2026 the winner was in the game it points to. The ids are the same every
year: 95–98, 99–102, 103 and 104, 105. A bye is not written down: a quarterfinal has one game that points to it.

It is read once for each game, four at a time, and only after the user opens a bracket. What it says does not change.

**Until then, or when a record can't be read, the bracket is derived** from the round in the headline and the seeds: the
seeds that can come out of each quarter are fixed (4-5-12, 1-8-9, 3-6-11, 2-7-10). The two agree on 2025 and 2026 in
the tests. What neither gives is a pair before its teams are known. Such a game has its place in the round and no line.

Asked and not there:

| Address | Answer |
|---|---|
| `/apis/site/v2/sports/football/college-football/` + `bracket`, `playoffs`, `tournament`, `tournaments/98`, `tournaments/98/bracket` | 404 |
| The same under `apis/v2`, `apis/site/v3` and `apis/common/v3`; pro football `playoff-bracket`; pro basketball `bracket` | 404 |
| `.../college-football/tournaments` | 200: an id and a name (`98`, `ncaaf-playoff`), nothing else |
| Core API `tournaments/98`, `tournaments/98/seasons/2026` | 200: `numberOfRounds: 4`, no games |
| Core API `tournaments/98/seasons/2026/bracketology` | 400, "not supported for football/college-football" |
| Core API `tournaments/98/...` `bracket`, `matchups`, `events`, `rounds` | 404 |
| The scoreboard with `dates=20261218-20270125` | 400. `seasontype=3&week=999&dates=2026` is 200, with the 11 playoff games only |

The other leagues are in the next part.

### Every league's playoffs (ez-091)

Checked on 2027-01-01 with plain keyless GETs. All of it is asked for only when the user opens a league's bracket
([ADR-021](adrs/021-playoffs-for-every-sport.md)). The addresses are in `data/espn/playoffs.rs`. `SITE` is
`https://site.web.api.espn.com/apis/site/v2/sports`, `V2` is `https://site.web.api.espn.com/apis/v2/sports`.

| League | Seeds, and the calendar | Games of the bracket |
|---|---|---|
| Pro football | `V2/football/nfl/standings?level=3` | `SITE/football/nfl/scoreboard?limit=300&dates=YYYY&seasontype=3&week=N`, N = 1, 2, 3, 5. Week 4 is the all-star game |
| Pro basketball | `V2/basketball/nba/standings?level=3` | `SITE/basketball/nba/scoreboard?limit=300&dates=YYYYMMDD` for the month the postseason starts in, then `dates=YYYYMM` |
| Hockey | `V2/hockey/nhl/standings?level=3` | The same on `hockey/nhl` |
| Baseball | `V2/baseball/mlb/standings?level=3` | The same on `baseball/mlb` |
| College basketball | `https://site.web.api.espn.com/apis/fitt/v3/sports/basketball/mens-college-basketball/powerindex?region=us&lang=en&limit=80&sort=resume.projectedtournamentorder:asc` | `SITE/basketball/mens-college-basketball/scoreboard?limit=300&dates=YYYY03` and `YYYY04`, with `groups=100` |
| College football | `SITE/football/college-football/rankings` | The board the app polls. Once it is gone from there: `scoreboard?limit=300&dates=YYYY&seasontype=3&week=999` |

`&season=YYYY` on the standings gives the last seeds of that season.

| Field | What arrived | What we use |
|---|---|---|
| Standings `playoffSeed` | 1–15 or 1–16 in each conference or league, division winners first (hockey: by points only) | The seed. It gave every pair of the first round that was played in 2025–26: 6 in pro football, 8 in pro basketball, 8 in hockey once its division rule is applied, and 4 in baseball |
| Standings `seasons[].types[]` | Start and end of the preseason (1), the regular season (2), the postseason (3), the off-season (4), and the play-in (5, pro basketball) | Where in its season a league is |
| Standings, third level | Divisions | Hockey: three from each division, two wild cards |
| `notes[0].headline` of a game | "East 1st Round - Game 1", "NBA Play-In - East - 8th Seed Game", "ALDS - Game 3", "AFC Wild Card Playoffs", "… - West Region - 1st Round" | The conference and the round |
| `series` of a game | The tally after that game, and `totalCompetitions` | Not used: see ADR-021 on streams that are behind |
| `curatedRank.current` of a tournament game | 1–16 | The seed in the region |
| Rankings `cfp`, else `ap` | 25 teams with their conference, and `lastUpdated` | The field of 12 |
| Power index `projectedtournamentseed`, `projectedtournamentorder` | 1–16 and 1–76, and `lastUpdated` | The field of 76, dealt over four regions in that order |

- **A college basketball game's record** has the place in the region, as in college football. One first-round game of each
  region is read, as it says which two regions meet in the Final Four. In 2026 66 of 66 winners were in the game it names.
- **The 2027 college tournament has 76 teams:** the March board already has 12 games of an "Opening Round", with no
  teams. The projected field's lines have 4, 6 (11), 8 (12), 6 (15) and 8 (16) teams, which makes the same 12 games.
- **Whole months are large:** April 2026 is 2.0 MB in pro basketball and 3.2 MB in hockey, and September 7.1 MB in baseball.
  So the month the postseason starts in is asked for by day.
- **Soccer** (`eng.1`) has a table, and no `playoffSeed`, round or final. **MMA** has cards of separate bouts.

Asked and not there:

| Address | Answer |
|---|---|
| `SITE/basketball/nba/` + `playoffs`, `series`; `SITE/hockey/nhl/bracket`; `SITE/baseball/mlb/bracket` | 404 |
| `V2/basketball/nba/` + `playoffs`, `playoff-bracket` | 404 |
| The scoreboard with `dates=YYYYMMDD-YYYYMMDD`, in every league here | 400 |
| `scoreboard?seasontype=3&dates=2026` in pro basketball, hockey and baseball | 200, but the season type is ignored: 300 games from January on, 4–6 MB |
| Core API `tournaments/22/seasons/2027/bracketology` | 200 with an empty list, for 2026 too |

### Hockey

Sunday's board was all scheduled. Saturday was 10 finals (period 3) and 2 finals in overtime
(period 4). Statistics mix a game line with a season line (`saves`, `savePct`, `goals`,
`ytdGoals`, `assists`, `points`). There was no shots-on-goal count. Those rows are not shown.

**Who is on the ice (ez-059, 2026-12-29).** Compared with the league's own on-ice codes, which the app does not read:
84 finished games, and five live ones that evening.

- **The board** does not say. Of 283 live boards 278 had only `lastPlay` in `situation` and five had `{}`, also during
  power plays.
- **The situation resource**, `https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/events/{id}/competitions/{id}/situation`,
  about 400 bytes, `max-age=8`. Over two live power plays `powerPlay` was 22 s and 32 s late at the start, and 1 s and 11 s at the end.
  `emptyNet` is not read: it was false in all 21 games that ended with a pulled goalie. A college game's has neither.
- **The summary's `onIce`** has an entry for each side with `teamId` and `entries[].athleteid`, the goalie included. The
  goalies are the `goalies` group of `boxscore.players[].statistics[]`. The last list of a finished game stays:
  82 of 84 were right, all 21 empty nets among them. Live it was up to 51 s late at the start of a power play, and 65 s and 22 s at the end.
- `plays[]` have a `strength` (701 even, 702 power play, 703 shorthanded, seen from the play's own `team`; 903 is a goal
  into an empty net). It does not tell a 5-on-3 or an extra attacker, so it is only used for the goals on the game page.
- A summary is about 500 KB, 49 KB compressed. The app does not ask for compression.
- No play text says that a goalie was pulled (0 of 12,706). "Goalie Stopped" and "Puck Frozen - Goalie" are whistles.

### Baseball

Sunday's board was empty (off-season). The 2026-10-24 sample is a final with hits, errors and
a score, and a note "World Series - Game 2". One game on the board, so it is not a doubleheader.
`situation` was empty.

### MMA

Captured on 2026-12-24: every UFC card of 2026 (595 finished bouts), PFL's last three (40), and the
UFC cards to come. **No card was on, so nothing here about a live bout has been seen.** The first
capture is planned for the UFC Fight Night on January 16, 2027.

An event is the card. `competitions[]` are its bouts, first one first and the main event last.

| Field | What arrived | What we use |
|---|---|---|
| Event `name`, `shortName` | `"UFC 335: Oliveira vs. Lopes"`, `"UFC 335"` | The card's names. The main event's two go by the names in it ("Song", not "Yadong"). |
| Event `date` | The first bout's time on most cards, and later or earlier on a few | The card starts at the earliest of this and every bout's `date`. The pre-start gate opens then (ez-035). |
| Event `venues[]` | Name, city, state or country | One line on the card's page. |
| `competitions[].date` | One time for each part of the card, not for each bout | The parts: the last time is the main card, the one before it the prelims, anything earlier the early prelims (`fight::segments`). The site board does not name them. |
| `competitors[]` | Two athletes with an `order`. No `homeAway`, no `team`, and not always listed in order | Order 1 is the first-named fighter, shown first. |
| `athlete` | Names, `flag.href`, and `accolades[]` with a `Belt` on a reigning champion | Name, surname and flag. A belt in a five-round bout makes it a title fight. |
| `records[].summary` | `"37-12-0"`: wins, losses, draws | Shown as it is. |
| `type.abbreviation` | `"Lightweight"`, `"W Flyweight"`, `"Catch Weight"` | The weight class. |
| `format.regulation.periods` | 3 or 5. Five UFC bouts said 4 and none of them got past the third round. One PFL bout said 0 | The rounds. 0 counts as 3. |
| `status.period` | The round | The round. It is never counted from the plays. |
| `status.clock` | Seconds **into** the round: 58 for a knockout at 0:58, 300 for a bout that went the distance | Seconds left are 300 minus this (`fight::seconds_left`). |
| `competitors[].winner` | One is `true`. Neither in the 8 bouts of 2026 that were a draw or a no contest | The winner. With none the card says "Draw or no contest", because the feed does not say which. |
| `details[]` | UFC only: a bout's plays, newest first, with no times. Never more than the newest 10 | Where the bout is, knockdowns, and how it ended. |
| `broadcasts[].names` | `["Paramount+"]` for UFC, on every bout | The card's network, once. |

**The words are matched in one file**, `crates/endzone-core/src/fight.rs`: the status names in
`STATUS_NAMES`, the plays in `PLAY_TYPES`, what the two say together in `BoutFeed::phase`, and the
direction of the clock in `seconds_left`. What a set of bouts makes of the card is the table on
`FightCard::roll_up` in the same file.

| Plays (`details[].type`) | What they say |
|---|---|
| `Fight Open`, `Walkout`, `Tale of the tape`, `Staredown` | The fighters are coming out. The card is on the air, and no round has started. |
| `Round Start` | The round is on. The director comes back here. |
| `Round End` | The minute between rounds, or the wait for the judges. |
| `Knockdown` | A new one counts for a minute. |
| `Fight Over`, `Unofficial Winner …`, `Results` | The bout is over, wherever they are in the list: the feed adds a correction after the end of about one bout in forty. |

Without a play (every PFL bout, or plays that are late) the status, the round and the clock decide. A
status name that is not in the table is read by its `state`: `in` is a bout in play.
`STATUS_FIGHTERS_WALKING`, `STATUS_FIGHTERS_INTRODUCTION` and `STATUS_END_OF_ROUND` are in other
people's code and in no capture. They are left out on purpose and take that rule.

What January 16 has to settle. Each is marked `CHECK 2027-01-16` in `fight.rs`:

| Question | What the app expects | If it is wrong |
|---|---|---|
| The status name of a live bout | `STATUS_IN_PROGRESS`, state `in` | Any other name with state `in` works too. Add it to `STATUS_NAMES` |
| Do the plays arrive during the bout, and how late? | Within a read or two | If not, the card still goes by the status and the clock. A walkout can then look like round 1 |
| Which way does the clock of a live round run? | Up, as on finished bouts | Return it as it is in `seconds_left` |
| Is the winner flagged by the time the bout is final? | Yes | The bout says "Draw or no contest" until the next read. `BoutFeed::status_over` is where to wait |

Not used, and why:

- **The core API** (`sports.core.api.espn.com`) has the plays with times and the names of the card's
  parts. Its answers can be 10 minutes old, and the site board's 8 seconds. The app makes no request to
  it for MMA.
- **The FightCenter page** is the only place that marks a title fight. It is a web page, not a feed, so
  it is not read. A vacant title, an interim title and every PFL title therefore show as ordinary bouts.
- **The scoreboard header** names each bout's part and place (`cardSegment`, `matchNumber`). The start
  times gave the same parts on the three cards that could be compared (UFC 335, January 16 and PFL
  Lyon), so it is not asked for.
- **`mma/ufc/rankings`** still had the champions of about 2021.
- **Boxing** has no feed here: every path tried answered 400 or 404.

## Summaries

`GET {root}/{path}/summary?event={id}` is polled for football with the plays, and for hockey games
that are tied or one goal apart (ez-059, who is on the ice). The same body
now also fills `GameDetail` (box score, leaders, scoring plays, venue, matchup). For any other game
it is fetched only while that game's page or stats panel is open (`game_detail` lease: 10 minutes
before the start, then 60 s desktop, 120 s phone on Wi-Fi, 180 s on mobile data in the foreground).

| Sport | Shape | Win probability | Used |
|---|---|---|---|
| College and pro football | `drives.previous[].plays[]` plus `winprobability[]` of `homeWinPercentage`, `tiePercentage`, `playId` | Present on the finals (197 and 178 plays) | Yes. The play's period, clock, type text, start down / distance / yards to the end zone, and the start team id match `SummaryPlay`. The header competitor `id` is the team id. |
| College basketball | Flat `plays[]` (113), not drives. `winprobability` present. | Present | Detail only, on demand (box score, leaders; runs derived from scoring entries of `plays[]`). |
| Soccer | `keyEvents`, commentary, box score, details. No `winprobability` key. | Absent | Detail only, on demand (box score, leaders; goals from `keyEvents`). |
| Pro basketball | `predictor`. `winprobability` was an empty list on a scheduled game. | Empty that day | Detail only, on demand (box score, leaders; runs derived from scoring entries of `plays[]`). |
| Hockey | No `winprobability` key. `onIce` lists the players on the ice. | Absent | Who is on the ice, for the director. Detail (goals with strength from `plays[]`; goalie saves). |
| MMA | None: 404 for a card. | Absent | No. The card's page shows what the board has, and nothing is asked for. |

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
| Clock | Real for every team sport that was in progress or final | College basketball `1st half 10:09`. Soccer `18'`, `57'`, `103'`, `HALF`, `FINAL`, `PPD`. Finals in overtime still read `FINAL`; the period keeps the OT count. |
| Score, rank, broadcast, dark logo | Present | Shown. Rank 99 is hidden. |
| Conference chip | A number on US boards; a league abbreviation on soccer | Empty for college and pro US sports. Soccer can filter on the league abbreviation. |
| Fight card | Everything but a live bout | The bout it is at with its round and clock (`R2 3:14`, `End R2`, `Walkouts`, `Up next`), every bout by part of the card, and each result: `KO/TKO · R1 0:58`, `Decision`. A PFL stoppage has its round and time and no method, because PFL sends none. |
| Matchup | See "Before the start" | On the game page and on an upcoming top event. A missing part is left out. |
| Stats panel and the story's stat line | Game lines for college and pro basketball once started, and for soccer once started | Field-goal percentage, threes, rebounds, assists, free throws; possession, shots, on target, corners, fouls, yellow cards. Scheduled, postponed, hockey, football and baseball say the feed has not sent them yet. |
| Situation bar | Football situation was not live. College basketball has no possession. | No down and distance from this day's football. No "ball", shot clock, run or foul row from college basketball. |
| Win probability | On the live college basketball last play, and on football summaries | The director can use the college basketball number. It is not printed as a caption. |
| Odds | On most boards, before the start | The spread, total and prices, with the sportsbook's name, on the game page and on an upcoming top event (ez-023). "Pregame line" once the game starts. |
| Director score | Computed in the core for a tiled game | Shown on the director panel and in the game sheet, with the reason and the factors. The missing college basketball possession means the last-shot factor will not appear for those games. |
