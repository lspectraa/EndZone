# ADR 017 — top-game ranking

- Status: accepted (defaults open, see [OPEN_QUESTIONS](../OPEN_QUESTIONS.md))
- Date: 2026-12-22
- Deciders: this session. Spectra asked for the algorithm on 2026-12-21 (ez-019) and gave the
  spec; the choices below are how it fits this app

## Context

The spec, "Multi-Sport Game Ranking Algorithm Specification", puts every sport on one 0 to 1 scale
and picks the games to show first when the app opens. It has two layers: a global score that a
background worker computes every 15 to 30 seconds and caches, and a personal layer on each request.
It is written for a server. EndZone has no server and no cache service.

Before this, the UI picked the top game from the score gap and a small bump for a ranked team
(`src/lib/recommend.ts`). A tied first quarter led over a field-goal game in overtime, and the
stakes, the user's teams and the user's leagues did not count.

## Options

1. **TypeScript, next to the old code.** Rejected. The odds, the season type and the moment a game
   ended never reach the UI. It would run on every render, and "late", "red zone" and "one score"
   would be defined twice.
2. **The director's FeatureScore (ADR-010).** Rejected. It does another job: it scores only games on
   a tile, looks ahead of a delayed stream on purpose, and sees no situation in a game that has not
   started or is over.
3. **A ranking module in the core, run on the engine tick.**

## Decision

We chose option 3, `crates/endzone-core/src/ranking`, because decisions live in the core, the
desktop and the phone share it, and the tick already is a background worker with an injected clock.

1. **Global layer.** The engine keeps the global scores for 15 s (`refresh_secs`). It computes them
   sooner when a game appears, starts or ends, when a hidden score comes on screen, or when a
   stream falls further behind.
2. **Personal layer.** Every snapshot takes the best 50 games plus the user's own, applies the
   multipliers, the boosts and the diversity pass, and writes each game's place
   (`GameView.topRank`, 1 first). The UI sorts by it and takes what fits.
3. **A place, not a score.** The UI only needs the order: Home's sport and conference chips can
   filter the list and keep it. The score stays in the core, so no screen can rank another way.
4. **Ranked by what the stream shows.** A game on a delayed stream is scored from the board its
   picture has reached. While its score is still hidden, it has no excitement. So the order never
   gives a score away.
5. **The numbers are in `ranking.json`.** Every weight and constant of the spec, plus the phrases
   that name a title round. The file is built into the app, so a change ships with a build: there
   is no server to send it. A test pins the spec's numbers, so a retune changes that test too.
6. **Nothing is guessed.** An input no feed has keeps the spec's neutral value.
7. **The hero follows the order, with no floor.** It is still the featured tile's game while that
   tile plays a stream. Otherwise the top game leads, even a starred team's rout. As before, a game
   in a commercial or a break gives way to one in play.
8. **The director is unchanged.** The ranking reads its thresholds, so the words mean one thing.

### Where each input comes from

| Spec input | EndZone source | When it is missing |
|---|---|---|
| `sport` | `Game.sport` (`SportId::from`) | Tennis and other sports have no board |
| `league_id`, team ids | `Sport::favorite_id()`, and `"<league>:<team id>"`, because ESPN reuses team numbers across leagues | - |
| `status` | Live: in progress, halftime, intermission, delayed. Upcoming: scheduled. Final: final | A postponed game has no place |
| `start_time_utc` | `Game.starts_at` | Treated as far off: T 0.10, no boost |
| `end_time_utc` | The first final board, when the game was seen on in the 10 minutes before it | The final has no place |
| `progress_raw` | Minutes played; outs in baseball. Overtime is any period past regulation | No excitement while the score is hidden |
| `win_probability_home` | `Game.win_prob`, from the feed only (never the director's estimate) | The score gap and the sport's sigma. Hockey and soccer always |
| `stage` | Season type 1 preseason, 2 regular, 3 postseason. A championship is a postseason game whose headline names the title round | Regular season |
| `home_rank_norm`, `away_rank_norm` | Poll rank, from 1.0 for #1 down to 0.52 for #25 | 0.5, which is every pro team |
| `pregame_underdog_gap`, `is_underdog_leading_or_tied` | The two teams' pregame win chances from the odds | 0 and false |
| `special_events` | Late red zone, two-minute drill, late lead change, red card, stoppage time, bases loaded, no-hitter watch | Penalty kick, empty net and late power play are in no feed |
| `favorite_team_ids` | Settings, favorite teams | A team saved without a sport gives no boost |
| `followed_league_ids` | Settings, favorite sports and typed scoreboards | No league is followed, so all count the same |
| `recently_engaged_league_ids`, `ignored_sport_ids` | Nothing in the app | Empty |

### How the spec was read where it leaves room

- The diversity penalty is 0.05 for the fourth game in a row from one league, 0.10 for the fifth,
  and so on. A game from another league that is closer behind than that goes first. It moves up, and
  the fourth game comes right after it, so games from one league keep their own order.
- A run counts only games in the same phase (live, upcoming or final). They are different lists on
  screen: games about to start must not cost a live game its place (ez-024).
- A final keeps the live weights with E at 0. The spec re-weighs only upcoming games.
- A final leaves the order after 60 minutes, when its freshness and boost are both 0.
- Equal scores go by game id, so the order does not flicker.
- A live or upcoming game that its sport's boards have left out for more than 10 minutes has no
  place (ez-024): its score is stuck at the last board that had it. The 10 minutes run to that
  sport's newest board, not to the clock, so being offline does not empty the order. The UI does not
  offer such a game either (`GameView.offBoard`).

## Code anchors

- `crates/endzone-core/src/ranking/mod.rs` — the module: why it is here
- `crates/endzone-core/src/ranking/config.rs` — the numbers and where to tune them
- `crates/endzone-core/src/ranking/feed.rs` — where each input comes from
- `crates/endzone-core/src/data/slate.rs` — `ended_at`: an end nobody saw is unknown; `off_board`:
  a game its boards dropped has no place
- `crates/endzone-core/src/engine.rs` — `GameView::top_rank` and `place_games`
- `crates/endzone-core/src/session.rs` — `Prefs::engine_config`: whose teams and leagues
- `src/types.ts` — `GameView.topRank`
- `src/lib/recommend.ts` — `inRankOrder` and `topGame`
- `src/lib/dayLists.ts` — Recommended today (ez-021): the order inside each part of the day, with NFL games first (ez-052) and a favorite team's game never cut by the cap (ez-078)
- `src/components/Home.tsx`, `src/mobile/lib/scene.ts` (`topEvent`, the phone) — the hero

## Consequences

- Good: one order for every sport on both screens, tested against the spec's checklist, and one
  file to tune.
- Good: it adds about 0.03 ms to a tick of about 0.75 ms with 300 games, and about 0.2 ms more
  every 15 s.
- Bad: the top game can change every 15 s as win probabilities move. The spec has no stickiness.
- Bad: a game that was over before the app opened has no place, because the feed has no end time.
- Bad: following a league rarely tells two games apart here. With favorite sports picked, the app
  polls only those, so every game gets the multiplier and the diversity pass never acts. With none
  picked, no league is followed (unless the user typed a scoreboard) and the pass covers them all.
- Follow-up: the missing inputs and the open defaults are in OPEN_QUESTIONS. The browser preview's
  recorded frames have no places, so it keeps the old order until they are exported again.
