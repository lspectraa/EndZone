# Open questions

These come from the UI exploration notes (2026-11-14). One is answered. For the rest, the MVP
ships the mockup behaviour as the default and makes the choice a setting where that was cheap.
Each entry gives the default and where to change it.

| # | Question | Status | Shipped default | Configurable? |
|---|---|---|---|---|
| 1 | Which visual direction (or mix)? | **Answered: Control Room, for now** | 01 Control Room is the default theme | Theme tokens in `src/theme/tokens.css` keep other looks possible (ADR-008) |
| 2 | Break tiles: dim in place or collapse? | **Answered 2026-11-18: neither, a lower-third** | A lower-third band over the visible stream (multiview v3) | No. "Collapse to a bar" was removed on 2026-11-18 |
| 3 | Featured game hits a break: auto-swap or hold a slate? | Default chosen (kept under ADR-010) | Swap to the best live game by FeatureScore (the fallback order when nothing passes the filter) | Settings → When the featured game goes to break → "Hold a “back after break” slate" (`FeaturedBreakPolicy::HoldSlate`; a game that is over is still left) |
| 4 | Pinning: pause for that tile, or turn the director off? | Default chosen (kept under ADR-010) | Pause the director for the pinned tile; unpin resumes. A game that beats the pinned one by stickiness + margin shows as a suggestion toast | Settings → Pinning a tile → "Turns the director off" (`PinMode::TurnDirectorOff`) |
| 5 | Default minimum dwell and sensitivity? | **Superseded 2026-11-22 (ADR-010)** | No minimum dwell, sensitivity or red-zone lock. Anti-thrash is stickiness 10 + margin 12 (a cut needs +22 for 15 s, easing to +4 at 45 s since ez-082), waived when the featured game's moment ends, it enters garbage time or its picture degrades | Settings → Director: switch margin 0–40, stickiness 0–20, highlight discount 0.1–1, lookahead on/off; Favorites → must-feature override. Every other knob is in `director/config.rs` |
| 6 | Is "Just scored" its own reason? | **Superseded 2026-11-22 (ADR-010)** | No. The spec has no "just scored" tier: a big win-probability swing is the "just happened" cue (`RecentSwingBonus` 10–15, `wp_swing` reason), and a score in the data still holds the cut until the featured stream has shown it | `SwingConfig` in `director/config.rs` |
| 7 | Spoiler-free mode for MVP or later? | Removed 2026-12-10 | Removed at Spectra's request on 2026-12-10 (news-feeds PR). The prefs key is ignored on load. | — |
| 8 | Is the app name OK? | Default chosen | **EndZone**, from the repository name (the notes' "Endline" was a placeholder) | Rename is a find-and-replace of the product name plus `src-tauri/tauri.conf.json` `productName`/`identifier` |
| 9 | Per-tile delay: manual only, or auto-calibrate? | Default chosen | Manual only: −/+ 0.5 s per click in the sources table, clamped 0–120 s | Auto-calibration from scoring-play timestamps is follow-up work (the replay harness already reports delay-hold time) |

## Decision log

- **Q1 (answered 2026-11-14 by Spectra):** "this should be the look for now". The UI matches
  `01-control-room`:
  - dark broadcast-truck palette
  - director and audio-follow switches, plus the Sources count, in the top bar
  - monospace ticker with win-probability bars
  - 4×3 stage with the red "PGM · Featured" tally
  - caption box with reason chip, "Why we're here" and dwell meter (now a switch-pressure
    meter)
  - director leverage list and news on the right rail (now each tile's FeatureScore)
  - highlights strip
  - footer with the placeholder note and key legend

  Because 01 dims in place, dim-in-place stays the default (Q2).
- **Q3/Q4** follow the mockup's "current behaviour" lines in the notes.
- **Q5 (2026-11-14, superseded 2026-11-22):** sensitivity mapped to a switch margin of
  30/24/18/12/9/6/4 leverage points for levels 1–7, after a 20 s minimum dwell, with a red-zone
  lock. Spectra's featured game algorithm (ADR-010) replaced all three with the spec's
  stickiness + margin. Stored `sensitivity`, `minDwellS` and `redZoneLock` values are ignored on
  load.
- **Q6 (superseded 2026-11-22):** the "Just scored" reason and its weight went with the old
  scorer. The swing bonus and the score-in-flight hold cover what it did.

- **Q2 (answered 2026-11-18 by Spectra):** breaks are a lower-third band with the stream
  visible underneath, never a full overlay; "Collapse to a bar" is removed. In the same review:
  finals are the user's call (Keep watching / Swap in a live game / Remove tile; the 10-minute
  auto-close is gone), and a kept final plays with sound (R11).
- **Multiview v3 minor questions (2026-11-18):** built with the mockup defaults: no separate
  director-caption toggle (CC = broadcast captions; the director caption shows on the main
  tile); `M` is a client-side master mute, not `clear_audio`; Remove tile on a final is
  immediate with a toast and no undo; Keep watching a final you weren't hearing keeps the
  picture only (the chip offers Listen); audio-follow turns off after Keep watching brings the
  sound back; the break gradient covers the bottom ≈45% of the tile.

## Other questions raised while building

- **Scorebug detection on live streams.** The matcher and its state machine are in the core and
  tested on fixtures. Sampling frames from the hls.js and mpv players is not wired yet, so live
  tiles run data-only detection (the sources table says "Data only"). The next step is to sample
  a downscaled frame every 1–2 s from `<video>` with a canvas, or use the mpv screenshot IPC, and
  call `Engine::bug_sample`.
- **mpv for tuner / MPEG-TS streams.** The core builds the launch arguments and IPC messages
  (`sources::mpv`). The shell does not spawn mpv yet; those tiles show a "Needs mpv" note.
  Embedded libmpv is still deferred (ADR-004).
- **ESPN only (ez-008, 2026-12-16; follow-up 2026-12-17).** The CollegeFootballData adapter was
  removed. The three items left open then are closed: ESPN scoreboard odds fill the pregame
  favorite for the Upset alert, the offline `--cfbd-dir` importer is gone, and there is no
  monthly call budget. A 401, 403 or 429 still backs off and retries. With no favorite sports
  every supported board is polled. League labels use the league's own name (the S8 row below
  was the generic-label default; it is superseded).
- **News in demo mode.** Since 2026-12-10 feeds (built-in and the user's) are polled in every
  mode, so demo mode shows real headlines; the fictional demo headlines show only until the
  first fetch succeeds. Clip channels are still read in live mode only.

## News feeds, game numbers and finals (2026-12-10)

Spectra approved the feature and every recommended default below, and has not yet confirmed the
four designer defaults (a)–(d). Each row is "Default chosen". The pull request is
[#15](https://github.com/lspectraa/EndZone/pull/15).

| # | Question | Shipped default |
|---|---|---|
| (a) | Last final closes and nothing else is on | Multiview switches to "No games on right now" by itself |
| (b) | A kept final and the auto layout | It still counts toward the layout until it is closed |
| (c) | Landscape Home, News and Stats | An 84 px left rail. Landscape used to be playback only |
| (d) | Narrow phone filler (under 150 CSS px) | Source and time are dropped; the thumbnail and headline stay |
| S1 | Yahoo `content:encoded` | Never parsed and no picture lifted from it |
| S2 | Built-in feeds on, polled in every mode | Yes. A fresh install contacts the built-in publishers |
| S3 | Games in a commercial when nothing is live | Keep showing them. "No games on" only when nothing is live, counting, kept or in a commercial |
| S4 | Fillers beside live games | On/Off, default On |
| S5 | Pictures on mobile data | Off unless the user turns them on. Cached pictures still show |
| S6 | Teaser length | Cards clamp with CSS. The summary shows the stored teaser (600 characters) |
| S7 | Built-in set | Six feeds. ESPN baseball is built in and off |
| S8 | Sport labels | Generic labels ("Pro BB", "Hockey") shipped here. Superseded 2026-12-17: the UI uses the league's own name |
| S9 | Phone 1+3 geometry | Keep the shipping side column. Narrow is by measured width |
| S10 | Landscape Home filter bar | Hidden in landscape. It shows again in portrait |
| S11 | Desktop hero height | 480 px |
| S12 | Retention and Clear headlines | 7 days / 500 items. No Clear button |
| S13 | Football sacks row | Dropped. The summary has no team sacks stat |
| S14 | Kept-final card | Expanded for 6 s or until the pointer leaves, then a small tag |
| S15 | Attribution | The feed's name on every card. "Provided by …" in the summary. No publisher logos |
| S16 | Tagging | The feed's sport, plus teams matched from aliases |
| S17 | Restart during a countdown | The countdown is not restored. A final that was not kept is dropped |
| S18 | Swap in a live game on the final card | In the tile menu. The card shows Keep watching and Close now |
| S19 | CFBD box score | "The game in numbers" stays hidden. A later pull request. Moot since ez-008: the CFBD adapter is gone |
| S20 | No-games extras | Parked-games line and the first-run sources line, when they apply |
| S21 | Home section label | Nav and page say News. The lane, rail and fillers say Headlines |
| S22 | Follow-ups | Resolve-time private-address check, a 5:00 setting, and reqwest gzip are separate pull requests |

## Featured game algorithm: stubs and follow-ups (2026-11-22)

The FeatureScore director (ADR-010) implements SPEC v1.1 for the sports the app tags. These
inputs are in no feed yet, so each is an explicit stub with a documented default. None of them
falls back to the old scorer.

| Stub | Default today | To complete it |
|---|---|---|
| Leverage index (`LeverageConfig::approximate_when_missing`) | Approximated from the expected win-probability swing of the next score; baseball from the run value and the base/out state | An adapter that ingests a feed LI. The approximation drives baseball's P3 and high-leverage triggers, so check it against real LI |
| Win probability when the feed has none (`WinProbConfig::estimate_when_missing`) | Logistic estimate from margin and time left, used for tension and LI only; never printed, never used for garbage time | Nothing, if every board carries WP. Turning it off makes tension 0 for those games |
| Series stakes and "high implication" (`inputs::stakes`) | Postseason from the feed's season type (pro football postseason = elimination); no clinch / decider multiplier, no +15 flat bonus | Series state and seeding / rivalry data on the game |
| ~~Hockey strength and empty net~~ | **Done 2026-12-29 (ez-059).** The situation resource's power-play flag and the players on the ice in the summary (ADR-010 update) | An empty net seen live. Finished games had it right 21 of 21 times, but the list was up to 65 s behind live power plays |
| Onside kick (`inputs::onside_kick`) | Never fires | A kickoff type on the play feed |

College basketball and soccer are scored since 2026-12-06 (`Sport::CollegeBasketball`,
`Sport::Soccer`; ADR-007 and ADR-010 updates). A check of the live boards that day is in
`docs/ESPN_DATA.md`. It settled the board and the shapes that were open:

- College basketball asks for group 50 (NCAA Division I). The board without a group was four
  games that involved a ranked team; group 50 was 41 games. Group 51 is everyone outside that
  division and is not requested.
- The one built-in soccer board is league 700, the scoreboard header's first winter club
  league. It was in progress that afternoon (halftime and full time). Other leagues were also
  live, including a first half, a second half and extra time. A typed path still replaces 700.
- Soccer halftime is `STATUS_HALFTIME` (id 23, state still in progress). Extra time in progress
  is `STATUS_OVERTIME` (id 24) with period 3. A postponed match is `STATUS_POSTPONED` (id 6)
  with state **post**, and the name is checked before that state so it stays postponed.
  College basketball in progress is `STATUS_IN_PROGRESS` with a half in the detail
  ("10:09 - 1st Half"). Its live `situation` is a last play and a win probability, not a
  possession, a down or a shot clock. Rank 99 means unranked. Team logos on the scoreboard are
  `logo` and `logoDark` strings; the parser prefers `logoDark`.

What they still lack:

- **Soccer** (SPEC §5): the minute, stoppage time, extra time and the shootout are in. Format /
  stage, aggregate score and VAR are in no board we read. Red cards are read from the board's
  details and shown, but do not move the score: should a red card late in a close game be a
  trigger? Spectra to decide. `season.type` on a soccer event is a season id, not 2 or 3, so
  postseason stakes never apply to a cup.
- **College basketball:** halves, the 30-second shot clock, the safe-lead garbage rule and media
  timeouts are in. The scoreboard has no bonus, no possession and no media-timeout flag, so the
  last-shot trigger and the ball half of the safe lead do not fire, and a media timeout is still
  the slate's clock cue. A summary header has foul and possession keys; on the live game they
  were empty while the box score had real fouls. The app does not poll that summary.
- **Status names still not seen** on a live board, matched loosely by text until they are:
  soccer shootout / penalties, the pause before extra time, abandoned; college basketball
  halftime and end-of-period. Finals through 3OT, and soccer first half, second half, halftime,
  extra time, full time and postponed, were seen and are fixtures.
- **More than one soccer league.** One board per sport stays. League 700 is the right single
  winter board. Following several leagues at once is still a product choice.
- **Soccer clock on the picture.** A count-up scorebug clock past 20:00 is read only when the
  feed's own clock is past 20:59 too; with no feed clock, a soccer stream syncs from the score.
- **A live football situation** was not on the board at about 17:30 UTC (the college week was
  final and pro football had not kicked off). The parser still reads down, distance, red zone
  and possession from the same `situation` object the synthetic fixture covers.
- **Lower-priority sports** (SPEC §5 analogs).
- **API vs. stream desync** (SPEC §7): the director trusts the feed for anticipation, but the
  core has no log to record a discrepancy. A replay metric would be the place for it.
- **Waiting for play to stop (ez-058, 2026-12-29).** Tuned on six pro football games, fourteen hockey games and
  the synthetic sweep. Real slates should settle: the 25 s cap (`StoppageConfig::max_wait_ms`), the 3 s a
  picture clock must stand still (a slow scorebug read makes it late, never early), and how far play-by-play
  runs behind the snap. A no-huddle drive can snap inside the 24 s. Soccer never
  waits. Only the featured tile waits: which games fill the small tiles is
  decided as before.
- **Focus on one game in Auto (ez-080, 2026-12-31).** Tuned on synthetic football and baseball slates. Real slates should
  settle: the lead of 30 past the switch margin, the 20 s hold and the 15 s rest (`AutoFocusConfig`), and whether a
  touchdown about to air in the 3rd quarter should hide another game's 4th and goal.
- **Cadence:** the director re-scores on every engine tick, not every 5–10 s. The shell ticks
  every `min(commercial check, 1 s)` (Settings → Timing, ADR-011). It is cheap and
  deterministic, so there was no reason to slow it down.
- **Watermark reader follow-ups (ADR-011, 2026-11-23).** The network-watermark stub is resolved.
  Open: linking a detected replay to the play it shows (SPEC §9), and stylised tag fonts on
  platforms without a system text engine (Linux). See-through marks are read since ez-047
  (2026-12-29), measured on synthetic frames only: real broadcasts need checking, above all snow
  games, animated marks and restreams with a mark of their own.
  The network mark alone now counts as a highlight on streams where it has been seen to leave
  for commercials, for up to 30 s (ADR-011, 2026-12-05); the 3-sample trust rule and the 30 s
  limit need checking on real broadcasts.

## Live page (2026-12-06)

Spectra has not decided these. The Live page ships the v8 mockup's default behind one flag each
in `src/lib/liveConfig.ts`. Flip the flag; don't fork the screen.

| | Question | Flag | Mockup default |
|---|---|---|---|
| a | Worth a look sits above Your teams | - | **Closed 2026-12-24 (ez-029).** Spectra had the section removed: Recommended today (ez-021) covers it |
| b | What you missed starts collapsed on desktop | `MISSED_COLLAPSED_BY_DEFAULT` | collapsed on desktop and phone. A saved toggle still wins. **On the page since ez-056**, with the newest five moments. The phone's sections don't collapse, so it has the newest two there |
| c | The status chip does not change the hero | `STATUS_CHIP_FILTERS_HERO` | `false`. Sport and conference still filter the hero |
| d | A channel's Live and Next rows come from today's games | `CHANNEL_SCHEDULE_SOURCE` | `games_feed`, matched on `GameView.broadcasts`. `off` hides the rows |
| e | Desktop "Show N more" caps | `GAME_LIST_CAP` | 8 cards, 8 rows. Phone 4 and 6 |
| f | Section order under the hero | `LIVE_SECTION_ORDER` | multiview, channels, teams, missed, games. The hero stays under the filter bar |
| g | Sport tab labels | `SPORT_TAB_LABELS` | All, CFB, Pro FB, CBB, Pro BB, Hockey, Soccer, Baseball |
| h | Add at kickoff. On the page since ez-020 as **Add at game start**, for every sport | `WATCH_LATER_AUTO_ADD` | on. Uses a free tile. If every tile is busy, a toast; it does not replace a busy tile and it does not join tile 5. Remind me, which the mockup shows beside it, is not built |

The alert rules are not on the page yet. The flags are in place so they can follow the same defaults. The College BB and Soccer tabs appear on
days those games exist (2026-12-06), like every other sport's tab.

## Day summary (ez-065, 2026-12-29)

Spectra has not decided these. Each is one constant in `crates/endzone-core/src/timeline/summary.rs` or
`timeline.rs`.

| Question | Shipped default |
|---|---|
| How far behind makes a win one of the biggest swings? | A 15% chance or less at some point while behind (`SWING_MAX_WP`) |
| How many rows? | 3 swings, 3 upsets, 6 results of your teams |
| What when none of the three has anything? | No summary |
| When does the day end? | A minute after its last game does (`SETTLE_MS`). A game the board never started is waited for until 6 hours after its time (`NO_SHOW_MS`) |

## Director score in the game sheet (decided 2026-12-06)

Spectra asked for the director score in the game panel. It shows in the game sheet opened from
a game on the Live page, desktop and phone, labelled "Director score", with the reason and the
main factors the engine already sends (situation points, the multipliers that are not 1, the
bonuses that are not 0). The rail and the phone director lists also show the number, for
development and testing. It stays off the tiles and the game cards.
A stream still behind the feed hides it, value and factors (they rise as a game gets close).
Open: should the sheet also show it for a game with no tile (the director
only scores tiled games today)?

## Top-game ranking: stubs and questions (ez-019, 2026-12-22)

The ranking (ADR-017) uses the formulas and numbers of Spectra's spec. These inputs are in no feed or
setting yet. Each keeps the spec's neutral value; none is guessed.

| Stub | Default today | To complete it |
|---|---|---|
| Playoff implications (`Stage::PlayoffImplications`) | Never set. The game counts as regular season (0.30, not 0.70) | Standings or seeding on the game |
| Penalty kick, empty net, late power play (`SpecialEvent`) | Never active | Those fields from a soccer or hockey board |
| When a game ended (`Slate::ended_at`) | Known only when the app saw the game on in the 10 minutes before its first final board. Any other final has no place | An end time in the feed |
| The title round (`title_round` in `ranking.json`) | A postseason game whose headline has the league's phrase. Only "World Series" has been seen on a recorded board. A phrase that does not match leaves the game at postseason (0.85, not 1.00) | Check each phrase on that league's title board |
| Strength of a pro team (`unranked_norm`) | 0.5, the spec's value for a team with no rank | Standings or a power rating |
| Leagues watched lately (×1.10) | None | A watch history |
| Sports to ignore (×0.80) | None | A setting |
| Tennis and other sports | In the config and the tests only | A board |

Spectra has not decided these:

| Question | Shipped default |
|---|---|
| Does a conference title game have playoff implications? | No. ESPN sends it as regular season, so it counts as that |
| A starred team's game is at halftime or in a commercial. Does it keep the lead? | No. The best game in play leads until it is back |
| A starred team's game that starts within 3 hours gets +0.80, so the spec's order can put it above a live game. Does it lead on Live? | No. A game that is on leads |
| With favorite sports picked, the app polls only those. Every game then gets ×1.30 and the diversity pass never acts. Is that right? | Yes. The spec never penalizes a followed league |
| How fast does the diversity penalty grow? | 0.05 for the fourth game in a row, 0.10 for the fifth, and so on |
| How long does a red card count? | The rest of the match |
| Show the ranking's score somewhere, like the director's in the side panel? | No. Only the place reaches the UI |
| Global scores every 15 or every 30 seconds? | 15 (`refresh_secs`) |
| Tune the numbers without a new build? | Not yet. `ranking.json` is built into the app, so a change ships with the next release |

## Recommended today: defaults to confirm (ez-021, 2026-12-23)

There was no design for these lists, so Spectra has not decided these. The hours and
the caps are constants in `src/lib/liveConfig.ts`.

| Question | Shipped default |
|---|---|
| When does each part of the day start? | Morning 06:00, afternoon 12:00, evening 17:00, late night 21:00 to 06:00, local time |
| How many games in each list? | 8 on desktop and on the phone (ez-052). A favorite team's game is always one of them, in place of the last game that is not; a list with more than 8 favorites has them all (ez-078) |
| Do NFL games lead other leagues? | Yes. Inside each Recommended today list, NFL games come first; each league group keeps the core's order (ez-052) |
| Where does the section go? | After Your teams, before All games |
| Show games that just ended? | No. The lists are what to watch now and later; finals are in All games |
| Repeat the game at the top of Live under On now? | Yes, so the list is the full order |

## Clips in the app: defaults to confirm (ez-022, 2026-12-23)

Spectra asked for clips to play in the app, "likely using youtube or some other similar method". There was
no design, so Spectra has not decided these. The section's place is in `src/lib/liveConfig.ts`; its words
are in `src/lib/clips.ts`.

| Question | Shipped default |
|---|---|
| Where does the section go? | After Recommended today, before All games, on desktop and phone. No clips in a game's sheet: playlist clips don't say which game they are from |
| Do the sport, status and conference chips filter clips? | No, for the same reason |
| Does a clip start by itself when it is opened? | Yes, with sound, because the user just pressed it. It starts muted when the app is muted |
| Does the next clip start when one ends? | No. YouTube's end screen shows; Next is one press away |
| What happens to live sound? | Live tiles are silent while a clip is open, and return when it closes. The saved mute does not change. A provider's own window can't be muted by the app |
| And in the background on the phone? | The clip pauses and the game can be heard again. Picture-in-picture closes the clip |
| What if a clip can't play? | The reason, Try again when that can help, and Open in browser. It never opens the browser by itself |
| How long to wait for YouTube's player? | 20 seconds without any answer |
| Clips and spoilers? | Titles show as the feed has them. A highlight's title can give away a score that a delayed stream has not shown yet |

Not possible without a wider change, so not done:

- **Real video thumbnails.** They are remote images, and the content policy allows only local ones.
  **Since ez-036 the cards have them, through the `ezimg:` cache** (last section of this page).
- **YouTube's own player script.** `script-src 'self'` blocks it. The app uses the same messages without
  it. They are not a documented interface: if YouTube changes them, clips fall back to Open in browser.
- **macOS and Linux builds.** There the app's page has no web address, and YouTube refuses an embed that
  gets no referrer (error 153). If a real build shows that, clips there offer the browser, and a fix
  needs the page served over http, a change to the Tauri config. Not tested on a device.
- **Direct video files.** No clip feed the app reads gives a playable official address, so there is no
  `<video>` path for clips.
- **Clip lengths.** The playlist request does not include them. A second request per poll would.

## Clips without a key: defaults to confirm (ez-028, 2026-12-24)

Spectra approved keyless clips and managing the channels in Settings: "yeah add that to the queue, make it
easy for myself and users". These choices are the build's. The channels are in
`crates/endzone-core/src/clips/presets.rs`, the timing in `clips/book.rs`, the words in
`src/lib/clipSources.ts`.

| Question | Shipped default |
|---|---|
| Which channels are on for a new install? | One per sport: ESPN College Football, NFL on NBC, FOX College Hoops, NBA, NHL, MLB and Premier League. Each can be renamed, turned off or removed |
| Which are one press away? | NBC Sports, CBS Sports, ESPN, FOX Sports, CBS Sports Golazo and March Madness, plus any default that was removed |
| Why not the NFL's own channel? | It refuses to play outside YouTube (error 150 for every video tried on 2026-12-24). It can still be added; its clips offer Open in browser instead |
| What happens to settings from before? | A saved list is kept as it was, without the defaults. An empty one gets the defaults, because it was empty for everyone who never set clips up. Emptying the new list keeps it empty |
| With a video API key? | The same channels are read through the API. If the API refuses, the public feed is used and a message says so |
| How many clips from one channel? | The 3 newest of each first, up to 12 in all; space left over goes to the newest of the rest |
| YouTube Shorts? | Left out of a channel's public feed when it has full videos too |
| How many channels? | Up to 20 |

Known limits: some NHL videos refuse to play outside YouTube too, and then offer Open in browser. An
`@name` is found by reading the channel's page; where YouTube shows a cookie consent page first, that
fails, and Settings asks for a `/channel/` or playlist link instead.

## Watch a recommended list in multiview: defaults to confirm (ez-027, 2026-12-23)

Spectra asked to "make sure the user can select the list to watch in the multiview, and that the
multiview will update dynamically as new games on the recommended list start." There was no design, so
Spectra has not decided these. The rules are in `src/lib/followList.ts` and `src/lib/useFollowList.ts`,
and the words are in `FOLLOW_TEXT` there.

| Question | Shipped default |
|---|---|
| Where is a list picked? | Watch in multiview on each Recommended today list, desktop and phone. On the multiview: the control bar's List button or `L` on desktop, Controls › Recommended list on the phone |
| What does the page do then? | It goes to the multiview at once, even if nothing on the list has started |
| Do the page's chips count? | Sport and conference do: what the row shows is what is followed, and the name says so ("On now · NHL"). The multiview's own picker always covers every sport |
| Which games are on the list? | On now: the row as shown, so it moves with the ranking. A later part of the day: its row, plus its games that have started, because the page moves those to On now |
| How many tiles does it fill? | As many as the row has games: 8 on desktop and on the phone, and never past the picked layout. A game that starts while the list is followed may use any other free tile |
| Which games go first? | NFL games, then the top-game order (ez-019, ez-052) |
| What if every tile is in use when a game starts? | It takes the tile of the lowest-ranked game the list opened, if it ranks above it (NFL first, then the top-game order). Otherwise it waits for a free tile. A change of rank alone never closes a game |
| Which tiles are never taken? | Ones the user opened, pinned or kept, the main game, the one being heard, and finals |
| What about ended games? | The usual one-minute countdown, or Keep watching. The next game on the list gets the tile after it closes |
| The user closes a list game | It stays closed until another list is picked. The next game on the list may use the tile |
| The user pins or keeps a list game | The tile is theirs from then on |
| Which way does a tile close? | Its stream leaves the tile and stays in Sources |
| How is it shown? | A bar over the desktop grid and a strip over the phone's: Following, the list's name, how many games are on, why others are not, and the next start. The row on Live says Watching. The bar hides in game fullscreen; the strip hides sideways. **ez-031 moved the bar into the side panel and the strip into Controls** |
| Stop | The bar, the strip, the row on Live, Off in the picker, or Controls on the phone. Every tile stays on. **Since ez-031 the bar's Stop is in the side panel and the strip's is in Controls** |
| Switch to another list | The old list's games stay until the new one needs their tiles, then go first |
| Stop or a switch while a stream is being found | No tile closes for that game, and nothing is said about it. If it is found it stays on: as the user's after Stop, as the old list's after a switch |
| A full board of eight, and no stream for the new game | The game that closed for it goes back on, after Stop too. It does not close for that game again |
| How long does it last? | Across restarts, until 06:00 local time, when the day's lists start over. The tiles stay on |
| A game with no stream | It is passed over and tried again every five minutes. The bar counts it; a message shows only for a game that has just started |
| No data connection | Nothing is opened or closed until it is back |
| Beside Add at game start (ez-020)? | The marked game comes first. A tile stays free for it once it is due, and with every tile in use the list gives one up |
| A game that goes on while the app is closed | It opens on a free tile at the next launch; it does not replace one |

Limits:

- **Saved playlist and tuner streams** open by themselves on a free tile while their game is on (as
  before). If the list gives up a tile with one of those, the shell may put it straight back. The list
  then leaves it alone.
- **A controller button.** Every button is taken, so a controller uses the bar and the List button.

## Pregame matchup and the game page: defaults to confirm (ez-023, 2026-12-23)

Spectra asked for "pregame matchup information on the top event and when clicking on the game to bring up
its page (flush out the page fully)." There was no design, so Spectra has not decided these. Which sections
a page has, and in what order, is `PAGE_PARTS` in `src/lib/matchup.ts`; the words are in `MATCHUP_TEXT` there.

| Question | Shipped default |
|---|---|
| Which game is the top event when nothing is on? | The best-ranked game (ez-019) of the next day that has games. A bigger game later in the week waits its turn. The phone keeps its rule: the best of today's games |
| And while anything is on? | As before: a game that is on leads. A final never leads |
| What does the top event show before the start? | "Up next", the start day and time where the score goes, records, the channel, then a short matchup: recent results, season stats (5 on desktop, 3 on the phone), the betting line, the weather, and injuries (2 names a team, then a count) or the season series |
| Its actions | Add at game start, and Full matchup, which opens the page. **Since ez-035 Watch and Select wait for the scheduled start** |
| Which click opens the page? | A card's title, a row, Details in a game's menu, and Full matchup on an upcoming top event. A click on a card's picture still plays the game, as before (**since ez-035 it opens the page until the scheduled start**). On the phone, Catch me up under the top event opens its page (**since ez-033 a tap on the top event does**) |
| Tabs or sections on the page? | Sections on one scrolling page, in columns on desktop (**laid out again in ez-032**). The phone keeps its BOX, LEADERS and SCORING tabs for the numbers |
| The page before the start | Recent results, season stats, season leaders; beside them the line, weather, injuries, series and the director score |
| The page once the game is on | The score, the situation, win probability, the line score, team stats, leaders and scoring first. Under them the matchup without the season leaders |
| The page after the final | The final numbers, recent results, the series and the pregame line. No injuries or weather |
| A stream behind the feed | The page hides the score and every number from the game, and says the score shows once the stream catches up |
| A postponed game | The matchup, with no start time |
| How is the line shown? | The favorite and its spread ("CWT −6.5"), the total, and "To win" prices, with the name of the sportsbook the feed gives. "Betting line" before the start. After it "Pregame line", because it is the last line from before the start, not a live one. No links and no advice |
| Hide betting lines? | No setting yet. They are information the feed already sends |
| How many recent results? | Five (**three once the game is on, since ez-032**), newest first, and none older than 120 days before the game, so a short list can't reach into an earlier season |
| How many injuries? | Up to 8 a team, in the feed's order. If only one team has a report the other says "None listed" |
| When is weather shown? | Only when the scoreboard says the stadium is outdoors. The feed sends a forecast for domes too |
| Units | °F and mph, as the feed sends them |
| Something is missing | Its row or section is left out. A game with nothing says "The feed has no matchup info for this game yet." once, on its page. The top event says nothing |
| Loading, errors and offline | Quiet. The page opens with what the scoreboard has (records, line, weather) and keeps the last answer if a later read fails |
| How often is it fetched? | One game at a time: the open page, or the top event when no page is open. Every 10 minutes before the start, then as before: 60 s on desktop, 120 s on the phone, 180 s on mobile data. A final is fetched once. A football or close hockey game the plays poll already covers is not fetched twice |
| The demo | A made-up matchup for every game, from an "Example Sportsbook" with placeholder players |
| Moving around the page | Focus starts on Watch, or on the first button that can be used while Watch is off. Each section is a stop, so the arrows and a D-pad walk and scroll the page. Esc, B, Back to Live and ✕ leave it |

What each sport's feed has (probed 2026-12-23, `docs/ESPN_DATA.md`):

| | Records | Results | Season stats | Leaders | Line | Weather | Injuries | Series |
|---|---|---|---|---|---|---|---|---|
| NFL | yes | yes | yes | yes | most games | outdoors | yes | no |
| College football | yes | yes | yes | yes | most games | outdoors | no | no |
| NBA | yes | yes | yes | yes | most games | no | yes | yes |
| College basketball | yes | yes | yes | yes | most games | no | no | no |
| NHL | yes | yes | yes | yes | most games | no | yes | yes |
| Soccer | W-D-L and points | yes | yes | yes | most games, with the draw | no | no | yes |
| MLB | in season | yes | no | no | in season | no | yes | yes |

Open or not done:

- **Baseball in season.** December only has preseason entries, so probable pitchers and season stats could
  not be checked against a real body. They are left out. Look again in spring.
- **Injuries for college and soccer.** The feed has none. Another source would be a new data adapter.
- **Career history between two teams, coaches, line movement and lineups.** The feed's summary has no
  steady field for them.
- **The live hero's numbers beside a delayed stream.** The hero hides the score then but its stat panel
  still updates, as it did before ez-023. The page hides both. Should the hero as well?
- **A click on a card's picture, or on the live top event.** On desktop the picture plays the game, and the
  live top event opens its page only from its menu. Should either open the page instead?
- **A page that opens in its own route.** It fills the window since ez-032, but it is still a dialog over Live, so
  Back returns to the same spot.

## The followed list in the side panel: defaults to confirm (ez-031, 2026-12-23)

Spectra asked to "move the control of switching or turning off lists to the panel so it doesnt take up
space on the multiview". There was no design, so Spectra has not decided these. Following a list works as
before (ez-027); only where its status and controls are has changed. The words are still in `FOLLOW_TEXT`
in `src/lib/followList.ts`.

| Question | Shipped default |
|---|---|
| What is left over the video? | Nothing. The grid and the phone's wall are the size they are with no list followed. Short messages still show, such as "Following On now" |
| Where is it on desktop? | First in the side panel, above On the grid: "Recommended list · Following", the list's name, the status, Switch list and Stop. A long status wraps |
| On every page? | Only on the Multiview. On Live, the list's own row has Watching and Stop |
| And with no list followed? | The panel is as it was before. The control bar's List button picks one |
| Where does Switch list open? | Inside the panel, under the buttons, so it covers no video. The control bar's List menu still opens over its button |
| What if the panel is hidden? | `L` or the control bar's List button opens the same choices there, and Off stops. The name and status show once the panel is back (the Panel button, or View on a controller) |
| Hidden, with no games on? | There is no control bar then, so `L` shows the panel while the picker is open, then hides it again. The choice to hide the panel is not changed |
| In game fullscreen? | The panel is hidden there, as before. `L` opens the control bar's List menu |
| Keyboard and controller | Right from the tiles reaches the panel. Up from the first stream in it goes to Switch list, and Right from there to Stop. After Stop, focus goes to the next control in the panel |
| Where is it on the phone? | The one Recommended list card in Controls. It was the fourth card with a list or without; now it is the first. Opened from a tile's Score sync, that card is still on top |
| Phone sideways? | The same card in the same sheet, first and in view |
| Wording | Unchanged: Following, Switch list, Choose a list, Stop, No list followed |

Open:

- **One more tap on the phone.** Switch list and Stop were on the multiview; now they are behind Controls,
  and nothing there says a list is followed. Should the Controls button have a mark while one is?
- **The panel hidden on desktop.** The control bar's List button says On, but its name and status need the
  panel. Is that enough?

## Phone bug audit and polish: defaults to confirm (ez-025, 2026-12-24)

Spectra asked for an "endzone mobile app bug audit and polishing". Most of it is fixes with one right
answer. A few needed a choice, and Spectra has not decided these.

| Question | Shipped default |
|---|---|
| What does a press on It's back, Keep watching, Close now or Not a break do to the controls? | Nothing. It used to show or hide them as well, and sideways they slid over the button |
| Where do messages show while a sheet, a tile menu, a story, a clip or Settings is open? | On top of it, at the bottom of the screen. Presses go through to what is under them |
| And a Director message with Keep? | It waits underneath, so its button can't be hit by mistake, and is there again if the sheet closes in time |
| Stop in the notification, or closing the picture-in-picture window | The sound is muted and the phone's session ends: no notification, no playback in the background. Turning the sound on in the app starts it again. Mute alone keeps the session |
| Mute, Stop or pulling the headphones during a call | It stays muted after the call |
| How long does the hint "Tap the screen for controls" stay? | 4 seconds, or until the controls are up. Once per install |
| A final on a small tile | A strip along the bottom of the tile, with the time left and Close now. The plate across the middle covered the score and was cut off |
| The top game has not started, or is postponed | No story card under it. It said "Tied 0–0" |
| Group by Conference on Live | Only when a game in the list has a conference, as on the desktop |
| A team in the news that the app has no name for | Left out of cards, of the team filter and of the story. With live scores all the feed gives is a number |
| Stream delay on the phone | −5, −0.5, +0.5 and +5 s buttons under the dial. They are off while the delay follows the picture |
| The phone's Settings sections | Without the desktop menu's numbers, which don't match the phone's list, and without the hints about keys |

Open:

- **"Use mpv for MPEG-TS tuner streams" on the phone** (Settings › Breaks & display) does nothing on Android.
  Should the phone leave it out? **Since ez-033 it does, as that spec's default** (last section of this page).
- **The text of Stream delay** says "you can also nudge it on the tile itself". On the phone that is Score sync
  in Controls. Should the phone have its own words?
- **The desktop has some of the same gaps.** Two quick changes in Manage feeds undo each other and a refused one
  says nothing; Open article fails without a word; the News page loads for ever when it can't be read;
  its cards and team filter show numbers for teams with live scores; Swap calls a halftime or final game
  Live; the delay dial can't be turned with a mouse. They were left alone here. Should they be fixed too?
- **The phone's keyboard.** Whether it covers the field you type in could not be checked without a phone. The
  Android project doesn't say how the window should resize.

## Dynamic background: defaults to confirm (ez-026, 2026-12-24)

Spectra locked the look ("AB-2 · Multi-plane architectural depth") and asked for a background that differs by
sport and changes while the home page scrolls. The spec left the first seven rows open and gave a default for
each. The others came up while building. Spectra has not decided any of them.

| Question | Shipped default |
|---|---|
| Can it be turned off, or toned down? | On or off, in Settings › Breaks & display › Dynamic background (on the phone, Settings › General). It starts on. Off is exactly the background from before. There is no intensity slider |
| Whose colours are at the edges? | The two teams of the featured game in the section you are looking at. At the top of the page, the top event's |
| What makes it change? | The section in the middle of the window: the top event, then each group in All games. The sections between those two keep the top event's |
| Hockey | The cool arena light with rigs overhead, as drawn |
| The marks on the horizon | Kept as drawn. Yard numbers, HALFWAY and the outfield distances are off-white at 26% and lean. CENTER COURT and CENTER ICE are smaller, upright and in the floor's colour at 18%; the spec's text has one style for all |
| Battery saver on the phone | Only the system's reduced-motion setting is followed. **Since ez-033 the app reads battery saver too, and keeps the background still** |
| Multiview, News and Manage feeds | The still background, as before. **Since ez-033 the phone's News, Manage feeds and Settings have the picture from the top of Live, held still** |
| When exactly does it change? | When the next group fills more of the middle fifth of the window than the one before it, as the spec's text says. In the locked scroll picture for basketball it has already changed 87 px earlier |
| The phone opens All games by status, not by league | The background follows the top game of each group, so it changes sport less often than on the desktop. Group by League goes league by league |
| Games that are all over, and a day with none | The quiet look, lamps dimmed to 25%, on the field of the sport that was played. With no games at all it is a football field |
| A team in navy, maroon or black | Brightened until it shows at the glow's 22%, with the same hue. Black uses the team's second colour |
| A team in white | Toned down to a light grey, so small text on it keeps 4.5:1 |
| No team colour in the feed | Amber on that side |
| A sport the app does not know | The stadium without a field, amber on both sides |
| Film grain | The app's own, as the spec asks. The locked pictures have none, so the app is evenly about 2% lighter than they are |

Open:

- **Should the phone go league by league however its list is grouped?** That is closer to the request, but the
  background would then differ from the heading next to it.
- **In a very tall window** the last group may never reach the middle, so its sport does not show at the
  bottom of the page. Should the end of the page always belong to the last group?
- **Small text on a line of the drawing.** Going by the average behind it, no text falls under its limit (4.5:1,
  or 3:1 for headings) because of the background. Where one bright line crosses a small label, like the edge
  of the roof behind "DEMO SLATE", the contrast on the line itself is lower, as in the locked pictures. Should
  the lines be fainter there?
- **Not tried on a phone:** how smooth it is, and what it costs in battery and heat (`docs/android.md`, items 39
  to 42).

## No stream before the scheduled start: defaults to confirm (ez-035, 2026-12-24)

Spectra asked: "make it so the user cannot watch a stream before a game is scheduled to start". The rule is
`Game::before_start` in the core and `src/lib/beforeStart.ts` in the UI. Spectra has not decided any of these.

| Question | Shipped default |
|---|---|
| A game with no start time in the feed ("Time TBD", and every game in the demo) | Not blocked. There is no time to compare, and none is made up. Watch and Find work as before |
| Exactly when does it open? | At the scheduled start in the feed, to the second. If the feed still says "scheduled" then, it opens anyway. There is no early window for pregame shows |
| A game that is on ahead of its listed time | Not blocked: the feed says it is being played |
| A delay before the first play, and a postponed game with a new date | Blocked until the listed start |
| What do the controls show? | A button that is off and says "Starts 7:00 PM", with the date on another day. Select is hidden. A click or Enter on a desktop card opens the game page |
| Add at game start (ez-020) | Still offered, on the page and in the menus. It opens the stream when the time comes |
| Channels | Not blocked. A network is on all day and is not one game's stream. A listing under Channels whose own text is a matchup is that game, and is blocked |
| A stream that is already on a tile | Left on, for example when the feed moves the start later, or a channel is matched to its next game. Only opening one is blocked, and so is Find another stream |

Open:

- **Should there be an early window,** such as 15 minutes for the pregame show?
- **Should a game with no start time be blocked** until the feed says it is on?

## The full game page: defaults to confirm (ez-032, 2026-12-24)

Spectra locked the design ("A · Broadcast Matchup Desk"), the full-width page and the phone's three tabs. Where
the spec's text and its pictures differ, or a picture and the app do, this is what shipped. Spectra has not
decided any of these.

| Question | Shipped default |
|---|---|
| How wide is the desk? | 1320 px of cards with 60 px beside them at 1440 px, as the spec's text says. In the pictures the cards are 1264 px |
| Watch before the start | Off, and it says "Starts 7:05 PM" (ez-035). The pictures show a Watch that can be pressed |
| Season stats and injuries during a game | In a third row, because the page had them before (ez-023). The pictures leave them out |
| Where do the weather and the season series go? | Rows of the line's card, as in the pictures. A game with no line has a card for each |
| The weather on one line | Three short rows: Weather, Wind, and Rain or snow. The feed's real text is too long for one |
| The place, twice | At the top of the hero and in the row of buttons, as in the pictures. A screen reader hears it once |
| The words "Win probability" | Gone from the bar, as in the pictures. A screen reader still says them |
| How many recent results? | Five before the start, three once the game is on. It says "Last 5 games" only when both teams have five |
| The word beside Director | "Multiview rank" before the start, "Rotation" after. The pictures use both before a start |
| Period columns in the box score | The periods the feed has sent. The pictures show all four with dashes |
| A smaller window (under 1376 px, like a Steam Deck) | The same columns. The line's and the director's text may take two lines there |
| The phone's hero | Keeps the down, the ball, win probability and the home or away record, which the pictures leave out |
| The phone's recent results | Both teams, as before. The picture shows one |
| The phone's main button | The same one as in the lists: Find, Add, or the tile it is on. The picture says Watch. **Since ez-033 the lists say Watch as well** |
| Runs in basketball | The team's short name is beside the run. Before, nothing said whose it was |

Open:

- **Two ways back.** Back to Live and ✕ do the same thing, side by side, as in the spec. Is one enough?
- **Right on a controller from the last card in a row goes up to ✕,** as it did in the drawer. The rule is the
  app's own (the nearest stop to the right, however far up), so changing it would touch every screen.
- **Not tried on a phone, with a real controller, or in a Windows or macOS window.** The top bar, the ring and
  the walk through the page were checked in Chrome and in tests.

## Channel cards: defaults to confirm (ez-030, 2026-12-24)

Spectra locked the look ("B · Marquee Control-Room Monitor"), the sideways grid, the logo with initials as the
fallback, and a Multiview button. The spec's text and its pictures differ in the first three rows; the text
was followed. The others came up while building. Spectra has not decided any of them.

| Question | Shipped default |
|---|---|
| Do the words on Watch and LIVE lean? | Upright on a leaning plate, as the spec's text says. In the pictures they lean too |
| A channel with nothing live | Its name stays at full contrast, as the text says. The pictures dim it |
| The frame inside the card's edge | Drawn as described: 4 px and a thin line. It can hardly be seen in the pictures |
| What colour is a channel's light? | Worked out from its name, so it is the same on every device. The pictures use other colours for the same names |
| What does In Grid mean? | Desktop: the channel is on a tile. Phone: it is on one of the phone's screens |
| Taking a channel off | The same as Remove on its tile. On the desktop that also removes the saved stream; the phone keeps it off screen |
| Is a click on the card itself Watch? | No, only Enter or A on it. A click on a game line opens that game's page |
| Two add-ons with a channel of the same name | Both cards say In Grid when one is on. The core also takes them for the same channel |
| The grey line under the name | Left out when it would only repeat the name |
| While a stream is being found | Multiview shows only its sign, so "Finding a stream" fits. The other cards' Watch and Multiview wait |
| The button hints on a card | Shown under the buttons on the focused card, only while a controller is in use |
| A wide or sideways phone | More than two columns, each at least 158 px |

Open:

- **Should a click anywhere on a card watch it,** as on a game card? The buttons are close, so a miss would
  start a stream.
- **A dark logo from an add-on** gets the same soft light behind it as a dark team logo. It has only been checked
  with drawn sample logos, not with a real add-on's.
- **Not tried on a phone or with a real controller.** The hints, R3 and hold A were checked in the browser and
  in tests.

## The phone's redesign: defaults to confirm (ez-033, 2026-12-25)

Spectra locked the pictures and the spec (FINAL-A) and asked that they work with the new background. The spec
left the first three rows open and gave a default for each. The others came up while building: a picture shows
something the app has no data for, leaves out a control the app already had, or does not say. Spectra has not
decided any of them.

| Question | Shipped default |
|---|---|
| Watch on a game that has no stream yet | One tap finds a stream and plays it. Switch stream, in the game's `…` menu, looks for another one. The other way would be to show what was found and let you pick |
| "Use mpv for MPEG-TS tuner streams" on the phone | Not shown. It does nothing on Android |
| The space above the docked "on screen" bar | Left clear. On the multiview, with Show and Remove, is further down the page |
| Two Watch taps while both games are being looked up | The player opens for the last one. The first goes on screen without taking over |
| A game that has not started | Add feed marks Add at game start (ez-020). The button then has a check and the start time |
| A stream that plays only on the desktop | The button says Desktop, and is off. The pictures have no such state |
| The words over the featured game | "Game of the hour" while it is on, "Up next" before, "Latest final" after. The pictures show only the first |
| "All live" in All games | Every game, the ones that are on first, as in the picture. Live only is in the Filters sheet, and becomes a chip while it is on |
| Worth a look | Not brought back (ez-029 took it off Live). Recommended today has its place under the featured game |
| Are the controls up when Multiview opens? | No, as before: a tap brings them up for 4 seconds. The pictures have them up |
| Layout in the quick controls | Cycles the modes for the way the phone is held. Upright: Auto, 1×N, 2×2. Sideways: Auto, Focus, 2×1, 1+2, 1+3, 2×2 |
| Audio in the quick controls | Mutes or unmutes everything. The volume is in Controls |
| The games that wait off screen | Listed beside or under the picture, best first, each with Swap in. One whose break is over says Put back |
| The player's `…` and `⛶` | `…` opens the tile's menu with Controls in it. `⛶` opens Picture, for the shape and Score sync |
| Back from the player | The tab it was opened from |
| Top story on News | The newest one. The feeds don't say which matters most |
| The Filters button on News | Beside Settings, because its rail is full. Each filter that is on is a chip you can remove |
| The counts, the last update and Feed status on News | At the end of the page. The pictures leave them out |
| Settings | A page over the tab you were on, and the tabs stay. A tap on a tab closes it |
| What the rows of Settings say | What is really in each group. The pictures also name a start screen, game alerts, quality and licenses, which the app does not have |
| Lower-third scorebug, off | Hides the score on the games. A football clock stays. There is no PGM chip |
| The background behind News and Settings | The one at the top of Live, held still. With a sport picked on News it is that sport's |
| Battery saver | Keeps the background still on every page, as reduced motion does |
| The red of the LIVE marks and of the count on Multiview | A little darker than in the pictures, so the white words on it reach 4.5:1 |

Open:

- **"Go to Home"** on the screen for no games leads to the tab that is called Live. The words are shared with
  the desktop, so they were left alone. Should they say Live?
- **The text of Stream delay** still says "you can also nudge it on the tile itself" (see ez-025 above).
- **Small text on a line of the drawing.** News and Settings have more small text on the background than Live, so
  it is a little darker there. By the average behind it every text is at least 4.5:1. On one bright line a
  count on Live is 4.45:1.
- **Not tried on a phone:** the reach of one thumb, TalkBack, the rail beside a camera cut-out, larger system
  text, and the battery saver (`docs/android.md`, items 41 and 43 to 47).

## Real pictures on Clips cards: defaults to confirm (ez-036, 2026-12-25)

Spectra asked for YouTube's own thumbnails, cropped to 16:9, with the app's art when one fails.

| Question | Shipped default |
|---|---|
| Which size? | `hqdefault`, the one every video has and the one the feed names. After the crop it is 480 × 270, for cards 258 px wide (desktop) and up to 176 px (phone). The 1280 × 720 file is about ten times larger and some videos don't have it |
| On mobile data? | As news pictures: none are downloaded unless "Pictures on mobile data" is on (off by default). Saved ones show, and the others keep the app's art |
| How long are they kept? | In the news pictures' cache: read again after 7 days, 64 MiB for both together, oldest out first |
| While one loads? | The app's art, then the picture takes its place. Nothing moves |

## MMA fight cards: defaults to confirm (ez-038, 2026-12-25)

Spectra set the rules on December 24: UFC and PFL together, live state from the site scoreboard, a stream that
opens at card start, an `Intermission` between bouts with the return at Round Start, and no boxing yet. The
others came up while building, and Spectra has not decided any of them. No card was on at the time, so nothing
here has been seen live ([ADR-018](adrs/018-fight-cards.md)).

| Question | Shipped default |
|---|---|
| When does the gap between two bouts start? | At the end of the fight, as Spectra set it. The tile dims 30 seconds later, on its stream's own time, and the director can leave. The result is read out about two minutes after the end (the median of the UFC's 2026 cards), so the judges' scores of a decision are missed. Waiting for the result would be a small change in `FightCard::roll_up` |
| What does a card's tile do in the gap? | The same as at a halftime. A stream that opened by itself leaves its tile and is back when the next fighters come out. One you put up stays, muted |
| Does the director always come back at Round Start? | Only when that bout scores more than the game that is up. A prelim often loses to a close football game |
| What is a bout worth? | The numbers the research suggested, in `FightRules`: a main event goes from 30 in round 1 to 70 in round 5, and a title adds 10. They have only been tried on made-up nights |
| Can you pick only UFC or only PFL? | No. They are one favorite, "UFC and PFL", and on Live each has a chip of its own. Someone who has already picked their sports gets MMA after ticking it in Settings › Favorites |
| How far ahead are cards listed? | 7 days, and each promotion's next card when it is within five weeks |
| Whose names are on a card? | The main event's before it starts and after it ends. In between, the two in the bout that is on or next |
| What is the gap called? | "Intermission", as between two periods. The place of the score says "Up next" with the two names |
| How are cards ranked in Top games? | As the sports without a row of their own (ez-019) |
| Is news matched to the fighters on a card? | No, only to a fighter you starred, by the full name |
| The stream delay | Set by hand, as for baseball. A fight's clock is on screen only in a round, and the graphic with the time of a finish looks the same |

Open:

- **The first live card is on January 16, 2027.** What it has to settle is listed in
  [`ESPN_DATA.md`](ESPN_DATA.md) under MMA, and each place in `crates/endzone-core/src/fight.rs` is marked
  `CHECK 2027-01-16`.
- **Titles.** The scoreboard shows the reigning champion's belt and nothing else, so a vacant, an interim or a
  PFL title looks like an ordinary bout.
- **PFL has no plays.** A stoppage there has its round and time but not how it ended, and there are no
  walkouts and no knockdowns.
- **Not tried:** a real stream of a card, and a real phone (`docs/android.md`, items 48 to 50).
- **Boxing** waits for a structured feed.

## The phone's Multiview: defaults to confirm (ez-040, 2026-12-26)

Spectra asked for a layout for each way of holding the phone, no navigation sideways and only
errors at the bottom. Live and Multiview stay separate tabs; Watch on Live opens Multiview, and
there is no player for one game. These came up while building, and Spectra has not decided any of them.

| Question | Shipped default |
|---|---|
| Is the desktop one page too? | No. It keeps Live, Multiview and News. It only lost the tile numbers on the score |
| What is on Live? | The board: the featured game, Recommended today, Your teams, Headlines, Clips, the director's queue and Channels. Watch opens Multiview |
| What does Auto show? | Upright 1×N. Sideways the desktop shape: 1+3 when one game leads, 2×2 when they are close. One game alone fills the width or the screen |
| How do you leave the sideways Multiview? | Turn the phone upright. Adding a game is also in a game's menu (long-press). With no game on screen the empty Multiview and a narrow rail show |
| What happens to a layout picked before? | It is not carried over. Both ways start on Auto |
| How do you see one game? | Focus sideways, or Show only this game in the tile menu. A double tap focuses that game and leaves the others on screen |
| Where is Keep, now that messages are gone? | On the game the director put on, for 8 seconds |
| Is the down and distance gone everywhere on the phone? | Only from the score on a game's picture. The featured game's card, the queue and the game page still have it. So do the desktop's games |
| What about the switch Fill spare multiview tiles? | It is a desktop setting now. The phone has no headline lists to turn off |

## Championship thumbnails: defaults to confirm (ez-053, 2026-12-27)

Spectra locked Direction A, when a game gets the foil, and the words of the tags. These came up while building.

| Question | Shipped default |
|---|---|
| Does a college conference title game get the foil? | No. The feed lists it as a regular-season game, and the foil is for the postseason |
| Does a soccer cup final? | Not from the feed yet. Its season type is a number of its own, so the core can't tell it is a postseason |
| Does a bowl game? | Only one whose headline names the national title. A semifinal has none |
| Where is the desktop banner's score? | At the left, as before. The board drew the names and score at the right; the seam is at 0.41 all the same |
| Where are the scores on the phone's card? | Beside the marks. The marks are lower now, and the scores were under them |
| Where do the league and clock go on a card with a tag? | Under the art. There is no room for them beside the tag |
| Which motif does softball have? | Its own four, and baseball's trophy. It has no games in the app |

Open:

- **Titles in MMA** are the reigning champion's bouts only, as in the ez-038 list above.
- **Not seen with live data:** every headline in the tests is from a recorded board or written like one. The
  first live check is the January playoffs.

## Old games: defaults to confirm (ez-087, 2027-01-01)

Spectra asked that ended games go from the multiview and Sources, that a game goes after 12 hours, and that the times
are logged and checked at the start. These came up while building (ADR-019).

**Answered by Spectra on 2027-01-01 (ez-088):** does a tile removed on the phone leave Sources too? "yes also clear it
from sources", and then "same for desktop". The other rows are still to confirm.

| Question | Shipped default |
|---|---|
| Does a game that ends vanish at once? | No. It has the minute with Keep watching, as before (ADR-016). One that ended while the app was closed is never shown |
| Does a pin, or Keep watching, hold a game for longer than 12 hours? | No. Both end with the tile |
| What counts as over? | Final, postponed, suspended, abandoned and cancelled. A delayed game stays |
| Which streams leave Sources? | The game's own: an add-on stream found for it, and one whose title names both teams or the card. Channels, networks and links with another name stay |
| And playlists, add-ons and tuners? | Never removed |
| A channel that is always on a tile? | A network, or a playlist channel that has shown no game, stays. One that shows a game closes 12 hours after that game came on |
| A game that has not started after 12 hours on a tile? | It leaves the tile and stays in Sources, and opens when it starts |
| How does a removed game come back? | Only by hand |
| How long does a tile removed by hand stay off? | **Answered 2027-01-01 (ez-088):** until you open the game again, on the phone and the desktop. The game's own stream leaves Sources with it. Channels, networks, playlists, add-ons and tuners stay |
| And a game swapped out on the phone? | 20 seconds, as before, with the same rule |
| What does an update do to streams saved before it? | They count as opened at the update, so they go 12 hours later at the latest, or when the board has their game as over |

## Baseball has no settings (ez-089, 2027-01-01)

**Answered by Spectra on 2027-01-01:** "get rid of the baseball section in the settings. have no hit watch on going
forward, do not count pitching changes as breaks going forward." The section had only those two switches. The saved
values of both are ignored, whatever they were.

| Question | Shipped default |
|---|---|
| A commercial does run during a pitching change? | A tile with a picture to read still calls it, when the scorebug is gone. A tile with only the data stays live |
| Can the no-hit watch be turned off some other way? | Not by itself. A multiplier below 1× turns all of baseball down for the director |

## A final on the thumbnail (ez-092, 2027-01-01)

**Asked by Spectra on 2027-01-01:** when a game goes final, show the final text on the thumbnail and take the color out
of its background.

| Question | Shipped default |
|---|---|
| Do the logos go grey too? | No, only the picture behind them. On the phone they did before |
| What does extra time say? | Final / OT. Baseball has its innings, as in Final / 11 |
| Does a postponed or canceled game look final? | No. It says Postponed and looks as before |
| And the bracket? | Its cards already say Final and have no picture, so they stay as they are |

## The playoff bracket: defaults to confirm (ez-090, 2027-01-01)

Spectra asked for a bracket opened from a playoff or bowl game's page, where a tap opens the game or adds it to the
multiview. These came up while building ([ADR-020](adrs/020-playoff-bracket.md)).

| Question | Shipped default |
|---|---|
| What does a tap on a matchup do? | It opens the game's page, live, later or final. A live game has Watch beside it, which puts it on the multiview |
| And on a game with no date yet? | Nothing. There is no page for it |
| Is the bracket only behind a game's page? | No. While there is one it is also on Live, desktop and phone, so it can be found when no playoff game is on |
| Does another bowl's page lead to it? | Yes, any college football game of the postseason |
| How long does it stay after the final? | While the scoreboard has one of its games |
| Which tournaments? | The College Football Playoff. The other leagues came with ez-091, below |

Open:

- **Not seen live:** a playoff game that ends while its bracket is open, and the feed filling in a semifinal. First check:
  2027-01-14 and 15.

## Brackets for every sport: defaults to confirm (ez-091, 2027-01-01)

Spectra asked for the bracket "for every sport", in the Sports section of the home screen, with "projected playoffs for
sports still in the regular season", and for "just … a new button". These came up while building
([ADR-021](adrs/021-playoffs-for-every-sport.md)).

| Question | Shipped default |
|---|---|
| A button for each sport, or one? | One, Brackets, with a picker. It opens the sport you filtered to |
| Which sport first, with no filter? | One whose bracket is on the scoreboard (now the College Football Playoff), else the NFL |
| Soccer and MMA? | No bracket. The Premier League is decided by its table, and MMA has no playoffs |
| What is a projection? | Who would play if the regular season ended now. It is not a forecast |
| College basketball has no seeds in its standings | ESPN's projected tournament field. Its regions are only numbered 1 to 4 |
| College football before the committee's first ranking? | The AP poll, and the page says so |
| What shows in the off-season? | The last bracket, with its champion, and a line that the season is over |
| How new is it? | It is read when you open it, and again after 10 minutes when you open it again. It does not change by itself, except for games on today's scoreboard |

Open:

- **Not seen live:** the NFL's first round with its teams (from 2027-01-11), a series while its games are on, and the
  76-team college tournament (from 2027-03-14). The headlines of its opening round may have other words than the board
  has now.
