# ADR-010: Featured game algorithm (FeatureScore)

**Status:** Accepted · 2026-11-22 · supersedes [ADR-006](ADR-006-director.md) · amended by
[ADR-011](ADR-011-big-moments-latency-watermarks.md) (big moments, stream latency, imminent
signals, tunable intervals, watermark detection)

## Context

The 2026-11-14 director (ADR-006) scored each game with weighted leverage signals and protected
the feature with a sensitivity-scaled margin, a fading switch cost, a minimum dwell and a
red-zone lock. Its weights were tuned to the replay metrics, not to what is at stake in a game.
Spectra's Featured Game Algorithm spec (v1.1, 2026-11-21) replaces it: rank every stream by a
continuous `FeatureScore` built from the situation rules for each sport, then layer playoff
stakes, the user's favourites, a delayed-stream lookahead and a highlight discount on top.

The old scorer is gone, not hidden behind a flag. `director/signals.rs`, `Weights`, the
leverage list, sensitivity, minimum dwell, the switch cost and the red-zone lock were removed.
The façade stayed: `Director::tick` (featured tile, caption, score list, dwell, pin, toasts),
`set_director`, `toggle_pin`, `feature`, `unpin`.

## Decision

Everything lives in `crates/endzone-core/src/director/`:

| Module | Role |
|---|---|
| `config.rs` | The one tunables module. Every SPEC §6 knob with its default, and the per-sport close / late / garbage constants, each labelled official, convention or suggested default. Serialisable (`replay --director-config`). |
| `situations.rs` | Curated situation rules: 28 `Reason`s on the P1–P9 tiers, close / late, the sticky garbage line, per sport (college and pro football, pro and college basketball, hockey, soccer, baseball). |
| `inputs.rs` | Input providers: win probability, leverage index, stakes, recent swing, excitement, favourites. A missing feed is a named stub. |
| `content.rs` | Live / highlight / unknown / non-content classification with smoothing, from the scorebug and the watermark reader (`breaks/watermark.rs`, ADR-011). |
| `moments.rs` | Big moments from the score log: kind, go-ahead / tying / walk-off, tier (ADR-011). |
| `score.rs` | `SituationScore` and `FeatureScore`, returned as a `FeatureBreakdown`. |
| `mod.rs` | Views, filter, ranking, hysteresis, anticipation flag, product safeguards. |
| `caption.rs` | Captions for the new reasons; numbers come from data only. |

### Score (SPEC §3)

```
FeatureScore = SituationScore × SportBaseWeight × PlayoffMultiplier × LivenessMultiplier
               × ContentTypeMultiplier
             + UserTeamBonus + UserSportBonus + AnticipationBonus + RecentSwingBonus
             + UpsetOrRankedBonus (+ high-implication bonus, stub: 0)

SituationScore = top trigger score
               + 10% of each other trigger it doesn't subsume (cap 10)
               + tension 15 × (1 − |2·wp − 1|)
               + leverage 20 × clamp((LI − 1) / 2)
```

- **Tiers:** P1 100, P2 85, P3 70, P4 55, P5 45, P6 35, P7 25–40 (+5 per inning from the 6th),
  P8 15–35 (scaled by time left), P9 upset 20 / ranked 10. Scoring chances are sport-tuned
  variants: football goal to go 45, 4th down 45, red zone 35; baseball high leverage 35, tying
  run up 35.
- **Multipliers:** favourite sport 1.3 (primary) / 1.15 (secondary); playoff 1.6, elimination
  2.2, clinch or decider 2.5; garbage 0.1; live 1.0, highlight 0.55, unknown 0.75, non-content
  0.1 and excluded.
- **Bonuses:** favourite team 20 + max(close and late 15, trailing or tied in a high-leverage
  spot 10) × team weight, capped at 50; favourite sport 0 by default (the multiplier carries it);
  anticipation P1 50 / P2 40 / P3 30, full when the moment reaches the stream within 60 s,
  fading to 0 at 120 s, plus 10 for a game about to enter a trigger window; recent swing 10–15
  for a win-probability swing of 10+ points over 3 plays (scaled to 15 at 30 points); upset or
  ranked 10.

### Selection (SPEC §4)

1. Each tile is scored on three views of its game: what the stream shows now (`now − delay`),
   the fresh view (state that reaches the stream within 60 s) and the ahead view (within 120 s).
   Challengers are rated on the fresh view plus the anticipation bonus. The featured game keeps
   the higher of its stream and fresh scores, so the director never drops a moment before it is
   on screen. A moment that ends in the data before the stream shows it (a drill ended by an
   interception 45 s ahead of the picture) is held: the featured game keeps that moment's
   score until its stream has caught up to it.
2. Filter: a live, eligible tile with FeatureScore ≥ 10, or any favourite. A garbage-time game
   passes only for a favourite when no clean game is left. If nothing passes: favourite, then
   the smallest margin, then the highest excitement index (SPEC §7).
3. Rank: FeatureScore, then leverage index, then the game that finishes sooner, then the user
   bonus, then live over highlight, then excitement, then the lower tile number.
4. Hysteresis: a challenger must beat featured + stickiness 10 + margin 12 (a barrier of 22). Since
   ez-082 that is the barrier right after a cut, and it eases while a game stays up (see the last update).
   The barrier is waived when the featured game entered garbage time, its strongest trigger
   since the cut ended, or its picture degraded (live → unknown → highlight). The first two
   waivers wait while a held moment is still on its way to the stream. With the must-feature
   override on, the user's close-and-late game is cut to at once and then held: only another
   must-feature game can take over, and only past the barrier.
5. Output: featured tile, reason with content type ("Live — CWT two-minute drill"), the whole
   score list for the rail, a dwell view (time on air, barrier, switch pressure), and a
   preemptive flag plus a "Switched early" toast when the lookahead drove the cut.

### Product contracts kept

Never feature a tile in BREAK and never cut to one in LIKELY break; leave a featured game in
LIKELY break only after its stream delay (the hold-slate policy keeps a featured game through a
break, but not past the end of the game); hold a cut while a score in the data hasn't reached
the featured stream (+6 s grace; ADR-011 holds the featured game's own score until it airs plus
the big-moment hold); pin pauses the director for that tile (or turns it off), and a
manual feature, director off and pinned modes turn suggestions into toasts; same inputs give the
same decisions; captions never invent numbers (win probability is printed only from the feed);
audio follows the featured tile while the director is on (e1445af).

### Interpretation decisions

The spec leaves these open. Each is a tunable or a comment at its call site.

1. **Lookahead window.** SituationScore uses the freshest state within `full_lead_ms` (60 s) of
   the stream, and anticipation looks to `max_lead_ms` (120 s). This matches the worked example
   (the score comes from the feed while the stream shows an older highlight) and keeps a
   long-delay stream from being cut to minutes early. Turning the lookahead off scores what the
   stream shows.
2. **Incumbent score** is the max of the stream and fresh views (see Selection 1).
3. **P9 is upset / ranked only.** A favourite team is not a P9 trigger; it is the capped user
   bonus. Letting it into the multiplied SituationScore would get around the +50 cap.
4. **User-team extras take the max** of close-and-late (+15) and trailing-in-high-leverage
   (+10), so the worked example's "favourite + close/late + trailing = +35" holds.
5. **The recent swing is counted once**, as the additive RecentSwingBonus (§3.1 and §3.7
   describe the same cue).
6. **Secondary triggers** count only when the top trigger doesn't subsume them (a two-minute
   drill subsumes red zone, goal to go, 4th down and close-and-late).
7. **Garbage time uses feed win probability only.** The pro-football 95% rule never reads the
   stub estimate, which would otherwise mark late one-score games as garbage.
8. **Ranges get one default** inside the spec's range (stickiness 10, swing 10–15, P7, P8, P9,
   anticipation 30–50), named in `config.rs`.
9. **No minimum dwell, red-zone lock or switch cost.** The spec's anti-thrash is stickiness +
   margin. "Protect the current drive" is listed only as a future extension (§9).
10. **The two-minute drill is a 4th-quarter trigger.** P2 reads "final ~2:00", so the drill
    (trailing or tied offense in a one-score game, in the red zone or on 4th down, inside the
    official 2:00 mark) fires only in the final quarter. Before halftime the same spot scores
    as goal to go, red zone or 4th down.
11. **"Situation ended" means ended on screen.** The waiver for a sharp drop compares the
    featured game's strongest tier with its peak since the cut. A moment the data showed before
    the stream did is held until the stream reaches it (`InFlight` in `mod.rs`), so the waiver
    never fires on a moment the viewer hasn't seen. The held score leaves out the lookahead
    bonus. A degraded picture still waives the barrier at once.

### Stubs

No feed in the repo carries these inputs yet. Each is a named provider or config flag with a
documented default; nothing falls back to the old scorer.

| Stub | Where | Default behaviour |
|---|---|---|
| ~~Network watermark detector~~ | **Resolved by ADR-011** (`breaks/watermark.rs`, `Candidate::watermark`) | REPLAY / HIGHLIGHT / LIVE tags and the learned network mark, with confidence and hysteresis, drive the classifier. Provider windows and embeds (no frames) are still Unknown (0.75, SPEC §3). |
| Win probability when the feed has none | `WinProbConfig::estimate_when_missing = true`, `inputs::estimate_home_wp` | A logistic estimate from margin and time left feeds tension only. Captions and the garbage rules never use it. |
| Leverage index | `LeverageConfig::approximate_when_missing = true`, `inputs::leverage_index` | No adapter ingests LI. It is approximated as the expected win-probability swing of the next score over an average one (SPEC §7); in baseball, the value of a run times the chance a run scores from the base/out state. |
| Series stakes and high implication | `inputs::stakes` | Postseason comes from the feed's season type (pro football's postseason is elimination by rule). Elimination / clinch / deciding games in a series and the +15 high-implication bonus never apply. |
| ~~Hockey strength and empty net~~ | **Done 2026-12-29** (`inputs::hockey_strength`, ez-059) | The situation resource's flag and the players on the ice. See the update below. |
| Onside kick | `inputs::onside_kick` → `None` | The onside-kick trigger never fires. |
| ~~Soccer, college basketball~~ | **Done 2026-12-06** (`CollegeBasketballRules`, `SoccerRules`) | Scored from the scoreboard: halves, clock, stoppage and extra time, close / late, garbage (college safe lead; soccer three up, or two up late). The live college basketball board has no possession, so the last-shot trigger and the ball half of the safe lead do not fire from it (`docs/ESPN_DATA.md`). No red-card, aggregate or format input (docs/OPEN_QUESTIONS.md). |
| ~~MMA~~ | **Done 2026-12-25** (`FightRules`) | Scored by the bout that is on: its round, its place on the card, a title and a knockdown. A card between two bouts is left, and comes back at Round Start without the switch barrier ([ADR-018](../adrs/018-fight-cards.md)). |
| Lower-priority sports | not modelled | Follow-ups in docs/OPEN_QUESTIONS.md. |

## Consequences

- Every decision still replays identically from a fixture, so the replay harness scores the new
  director. The baselines were refreshed for this change (docs/EVAL.md has the before and after
  and the rationale). Against the old director, football scoring plays caught live went from
  74.7% to 59.7% and baseball's late, close spots featured went from 86.0% to 90.8%: the spec
  ranks stakes over raw scoring-play capture. The no-break hard rule still holds on every seed.
- Settings expose the spec's knobs (switch margin, stickiness, highlight discount, lookahead,
  must-feature override). The retired prefs (`sensitivity`, `minDwellS`, `redZoneLock`) and the
  old `DirectorConfig` keys are unknown keys now and are ignored on load.
- The rail shows each tile's FeatureScore, with the reason, for development and testing. The
  game sheet also shows the number, with the reason and the main factors.

## Update (2026-12-05): the desktop's Auto layout follows the scores

Requested by Spectra on 2026-12-05. Auto used to pick a main tile plus the rest (1 + n) from
the number of games on alone. Now the core decides the shape (`director/auto_layout.rs`,
`UiSnapshot::auto_style`) and the UI (`src/lib/slots.ts` `autoLayout(count, style)`) picks the
layout of that shape for the count; the presence rules (commercials fill spare slots; halftime,
intermission and delay stay off) are unchanged.

- **Games in play:** tiles with a stream in Live or LikelyBreak that have a rail row. Their scores
  are the rail's FeatureScores (rounded to 0.1, no stickiness).
- **Standout:** the top score leads the runner-up by more than the switch margin
  (`HysteresisConfig::margin`, Settings → Switch margin, `directorMargin`). No new dial.
  Compared in tenths, so float noise can't decide it.
- **Standout → 1 + n** (1 + 3, 1 + 5, 1 + 7). **No standout → equal grid** (Quad, Six, Eight):
  every score within the margin, close leaders plus a laggard, a lead exactly equal to the
  margin, and ties are all grid. Fewer than two scored games in play → 1 + n (nothing to
  compare; the director's pick stays large). One game on is Focus either way.
- **Two games** use the 4-tile layouts (1 + 3 or Quad) since Side by side was removed; spare
  slots take games in commercial or stay empty. (Side by side again since 2026-12-31, see below.)
- **Settle:** a new shape shows after it has been wanted for `AutoLayoutConfig::settle_ms`
  (8 s by default, bounds 0–60 s, Settings → Director → Auto layout wait). The UI sizes the
  named layout from games that are on. A game in a commercial does not size the grid; it fills
  a spare slot of that layout, ahead of a headline filler. A game that comes back, including a
  manual "It's back", joins on that tick so it stays in the multiview and a headline filler
  yields its rectangle. A change of the featured game applies the layout on the same tick, so
  the picture and the audio move together. Adding or removing a stream applies at once.
- The phone has no Auto (1 + 3 / 2 × 2 is the user's pick), so this does not apply there.

## Update (2026-12-27): a pinned game keeps Auto on 1 + n

Requested by Spectra (ez-050). While the pinned game is live, Auto uses 1 + n (Focus when only one game is on) on the desktop and on the phone's Auto layouts, and the pinned game stays in the featured slot. While that game is on a commercial, halftime, intermission, delay or final, Auto uses the usual score rule. Halftime still counts when commercial detection is off. When the game is live again, Auto returns to 1 + n. A layout the user picked by hand is unchanged. Pinning, unpinning, or the pinned game entering or leaving a break applies on that tick.

Code anchors: `crates/endzone-core/src/director/auto_layout.rs` (`AutoLayout::tick`), `src/lib/slots.ts` (`autoBoard`), `src/mobile/lib/tileSlots.ts` (`resolveLayout`).

## Update (2026-12-29): an ordinary cut waits for play to stop (ez-058)

Requested by Spectra. A cut that only follows the scores used to land whenever a challenger cleared the
barrier, one time in four in the middle of a play. It now waits for a stoppage on the stream it leaves, for
25 s at most (`StoppageConfig`).

- **Everything is read as of the stream**, not the feed: the data at `now − delay`, and the clock on the picture.
- **Play is stopped** in a break the stream has reached, on a replay, up to 30 s after a score (basketball
  12 s, it plays on), when the picture's clock has read the same for 3 s, from 8 s to 24 s after a football
  snap, and for 12 s after a board whose last play is a whistle, a new count or a new down.
- **Nothing to wait for** means no wait. Soccer has no regular stoppage, and a fight round with more than 25 s
  left will not end in time.
- **These never wait:** big moments, leaving a break, a featured picture that degraded, a fight that starts again,
  and a target whose own stream already shows sudden death or the final two minutes of a one-score
  game. A wait also ends when the situation the cut is for reaches the target's stream.
- A better challenger during a wait takes it over without a new 25 s. If no challenger is left, the cut is dropped.

Where the numbers come from (final games of 2026-12-27 and 2026-12-28, read once):

| Number | Measured |
|---|---|
| 8 s for a football play | Six pro games. ESPN's `wallclock` is the snap. Incomplete passes: median 4–5 s, 90% within 8 s, 95% within 11 s |
| 24 s to the next snap | Same games: 2% of snaps came sooner, 5% within 30 s, median 44 s |
| 12 s after a whistle on the board | Fourteen hockey games: 95% of faceoffs came 23 s or more after the whistle, median 35 s |
| 30 s after a score | Same games: 95% of faceoffs came 37 s or more after a goal. Football's next play: median 62 s |

The 24-seed football sweep, with the wait off and on:

| | Off | On (25 s) |
|---|---|---|
| FeatureScore cuts in the middle of a play | 473 of 2,006 (24%) | 140 of 1,923 (7%) |
| Scoring plays caught live | 90.5% | 90.4% |
| Red-zone trips featured | 90.2% | 89.9% |
| Switches per live hour | 33.6 | 32.8 |

606 cuts waited, 11.0 s on average. A cap of 15 s left 179 mid-play cuts, 20 s left 159 and 30 s left 134. The
gate's baseline did not need a refresh. The sweep is synthetic, so the numbers still need tuning on real slates
(`docs/OPEN_QUESTIONS.md`).

Code anchors: `crates/endzone-core/src/director/stoppage.rs` (`on_stream`), `director/mod.rs` (`wait_for_stoppage`), `director/config.rs` (`StoppageConfig`), `data/parse.rs` (`play_stopped`), `engine.rs` (`note_clock`).

## Update (2026-12-29): hockey strength is read (ez-059)

`inputs::hockey_strength` was a stub, so the power-play (35), 5-on-3 (45) and empty-net (70) triggers and the
power-play imminent bonus (+8) never fired. The priorities and conditions are unchanged: a power play and a 5-on-3
count in a tied or one-goal game, an empty net when the side that trails by one pulled its goalie.

The scoreboard says nothing about who is on the ice: 278 of 283 live boards had only `lastPlay` in `situation` and
the other five nothing, also during power plays. Two other bodies do.

| Input | Source | Fallback |
|---|---|---|
| Power play | The `powerPlay` flag of the game's situation resource (about 400 bytes) | The players on the ice |
| 5-on-3 | The players on the ice (`onIce` in the game's summary), while there is a power play | None |
| Empty net | The same: no goalie on the side that trails, in the last 6:00 of the 3rd (`HockeyRules::late_secs`) | A last play that says the goalie is off ("goalie pulled", "extra attacker", "empty net"), in a late one-goal game |

- **Checked against the league's own on-ice codes**, which the app does not read. At the end of 84 finished games in
  December 2026 the players on the ice were right in 82, among them all 21 that ended with a pulled goalie.
- **The feed's `emptyNet` flag is not used.** It was false in all 21 of those games.
- **Live, over two power plays on 2026-12-29** (read every 10 s or so): the flag was 22 s and 32 s late at the start and
  1 s and 11 s at the end. The players on the ice were up to 51 s late at the start, and 65 s and 22 s at the end. So the
  flag goes first.
- **Why only late, and only the trailing side:** in 41 games the trailing side was the one without a goalie on all 112
  events of late one-goal games. Earlier, goalies left for a few seconds on delayed penalties, often in a tied game or on the side that was ahead.
- **An extra attacker is no power play.** One skater is taken off a side without a goalie before the sides are compared.
- **The wording has not been seen.** None of the 12,706 ESPN plays in those 41 games mentions a pulled goalie, so the
  fallback is there for a board that starts to say it.
- **Polling:** only for games in play that are tied or one goal apart, at the play-by-play setting. The flag is asked for in
  every such game. The summary is asked for as before (the three games that matter most), and a game on a power play
  ranks with football's red zone there. What was read more than two minutes ago is not used. An open game page
  uses the same summary.

Code anchors: `crates/endzone-core/src/director/inputs.rs` (`hockey_strength`), `data/espn/hockey.rs` (`skaters`, `power_play`), `data/slate.rs` (`SKATERS_FRESH_MS`), `engine.rs` (`close_hockey`), `session.rs` (`power_play_jobs`).

## Update (2026-12-31): Auto shows one game alone (ez-080)

Requested by Spectra. With two or more scored games in play, Auto can now give the whole stage to the featured
game: the Focus layout, which Auto used only when one game was on. The core sends it as a third shape,
`AutoStyle::Focus`, on top of the grid and 1 + n rule, which runs on unchanged underneath. The layout that comes
back is the one Auto would have had anyway.

**Two reasons.**

- **A standout.** Its FeatureScore leads *every* other game in play by more than the switch margin plus
  `enter_lead` (30), so by more than 42 with the default margin of 12, and is at least `min_score` (60). 1 + n
  still needs only the margin. Garbage time is never a standout. A second stream of the same game is not another
  game, and a stream nobody decodes is compared at its score on a live picture.
- **A big moment coming up** (`TileScore::moment_next`), which needs no lead. From 30 s before the stream reaches it
  (`lead_ms`, 20 s until ez-082) until the stream has shown it. Focus does not start in the last 10 s before the play
  (ADR-011, last update):
  - a P1–P4 situation: sudden death, a walk-off chance, the two-minute drill, a one-possession game in the final
    2:00, a last shot, an empty net, high leverage late, any overtime;
  - a scoring chance in a close game late: the red zone, goal to go, 4th down, a two-point try, an onside kick, a
    power play. Earlier in a game these do not count, because on a full slate some game nearly always has one;
  - a scoring play the feed has and the stream has not shown, of tier 1 or 2 (ADR-011). Field goals do not count.

**Only the featured game,** so the picture and the audio stay on one game. A standout the director has not cut to
waits for that cut.

**In and out.**

| | |
|---|---|
| In | At once for a big moment, and for a standout when the director cuts to it. A featured game that pulls away has to stay a standout for the Auto layout wait (8 s) |
| Stay | While the lead is over the margin plus `exit_lead` (15; 27 in all), a moment is coming up, or the director holds the game for one. The others going to commercial changes nothing |
| Out | When none of that has held for the Auto layout wait, and after `hold_ms` (20 s) at the earliest |
| Out at once | A pin, the director or the setting turned off, a stream added, the featured game off the air, or the feature moving to a game with no reason of its own |
| In time | Another game's big moment ends it 15 s before that play at the latest, ahead of the wait and the hold (ez-082) |
| Rest | The usual layout stays for `rest_ms` (15 s) before the next Focus. A cut from one such game to another stays in Focus |

**What it gives way to.** A pinned game, in any state, and a screen pinned on the phone (ez-050). Another game with a big
moment of its own coming up: both stay in view. A final on the board, whose countdown has to be seen (ADR-016). A
layout the user picked by hand is not Auto's, so none of this applies to it.

**On the phone** it applies held sideways. Upright every game in the stack is already as wide as the phone, so one
alone would be no larger, and the stack stays.

**The setting** is Settings → Director → Focus on one game (`autoLayoutFocus`, on by default); on the phone also under
Multiview. The thresholds are in `AutoFocusConfig`, not in Settings.

Where the numbers come from, over 8 football and 8 baseball synthetic slates (share of the time with two or more
games in play; finals taken down after their minute):

| | Football: time in Focus | per hour | median | Baseball: time in Focus | per hour | median |
|---|---|---|---|---|---|---|
| Lead 20, stay 10 | 23.5% | 14.6 | 40 s | 22.9% | 8.6 | 41 s |
| **Lead 30, stay 15** | **17.7%** | **12.8** | **31 s** | **21.6%** | **8.6** | **38 s** |
| Lead 40, stay 20 | 13.1% | 10.8 | 27 s | 18.0% | 7.9 | 31 s |
| Lead 30, no wait, hold or rest, one threshold | 16.0% | 15.0 | 23 s | 19.3% | 10.0 | 23 s |

Of football's 12.8 an hour, 6.0 were for a play about to air, 5.4 for a standout and 1.4 for a situation. The last
row also came back within 15 s of leaving 62 times in football, against 28 with only the rest removed. The shape
changed 50 times an hour instead of 33.5. The slates are synthetic, so the numbers still need tuning on real ones
(`docs/OPEN_QUESTIONS.md`).

Code anchors: `crates/endzone-core/src/director/auto_layout.rs` (`focus_case`, `FocusGate`), `director/mod.rs` (`decides_soon`, `moment_step`), `director/situations.rs` (`decides_next`), `director/config.rs` (`AutoFocusConfig`), `src/lib/slots.ts` (`autoBoard`), `src/mobile/lib/tileSlots.ts` (`resolveLayout`).

## Update (2026-12-31): two games are side by side (ez-083)

Requested by Spectra. With two games on, Auto is Side by side in both of the core's shapes, `main_plus` and `grid`. The
core and its shapes are unchanged: `autoLayout` in `src/lib/slots.ts` makes the choice, and `resolveLayout` on a phone
held sideways. Three things come first, so that nothing that was on screen goes away:

- a live pinned game keeps 1 + 3 and its large tile (ez-050);
- Focus shows the featured game alone (ez-080);
- a third game in a commercial keeps 1 + 3 or Quad on the desktop, where it has a spare slot.

Neither game moves when the director cuts to the other one. Side by side has no spare tiles, so no headlines show in it.

Code anchors: `src/lib/slots.ts` (`autoLayout`, `autoBoard`), `src/mobile/lib/tileSlots.ts` (`resolveLayout`).

## Update (2026-12-31): the barrier eases while a game stays up (ez-082)

Requested by Spectra: more switches between games. The barrier of 22 points was the same a second after a cut and ten
minutes after it. Most games score within 22 points of each other, so an ordinary game stayed up until it went to a
commercial or another one reached a big moment.

**Now the barrier depends on how long the featured game has been up** (`HysteresisConfig`, `eased_barrier`).

| Time on air | Barrier before | Barrier now |
|---|---|---|
| 0–15 s (`ease_after_ms`) | 22 | 22 |
| 30 s | 22 | 13 |
| 45 s and later (`ease_over_ms` 30 s) | 22 | 4 (`ease_floor`) |

It falls by 18 points (`ease_points`), not by a share. Switch margin and Stickiness keep their defaults, range and saved
values: a margin of 40 eases from 50 to 32, so a user who asked for few cuts still gets few.

**Against flapping.**

- The barrier is whole for 15 s after every cut and at 13 points after 30 s. A big-moment cut is made early on purpose, so
  there the time counts from the start of the play (ADR-011, last update).
- The game a cut just left has to clear the whole barrier for 90 s (`return_guard_ms`) to come straight back. Two games
  that take turns therefore stay where they are; a third game is not held. Without this guard the quick returns (back
  within a minute) rose from 196 to 337 over the football sweep. With it there are 259, among 21% more cuts.
- It never falls under 4 points, so scores that drift by a point or two move nothing.
- The waits that were there stay: a cut still waits for play to stop (ez-058), for a score to reach the stream, and for
  a big moment's hold.
- A pin and the director's off switch keep the whole barrier, since there the result is a suggestion.

**What was tried** (24 seeds, 8 games; switches per live hour, football and baseball; quick returns, both added up):

| Variant | Football | Baseball | Quick returns |
|---|---|---|---|
| Before: 22 points, always | 32.8 | 18.1 | 328 |
| Flat 10 | 35.1 | 19.6 | not counted |
| Flat 5 | 37.2 | 21.0 | 569 |
| Eased, no return guard | 37.1 | 21.0 | 554 |
| **Shipped: eased, with the guard** | **36.6** | **20.7** | **412** |
| No barrier at all (the ceiling) | 42.4 | 28.9 | not counted |

The switch margin itself was left alone, because the phone's screen swaps (`slots.rs`) and the Auto layout compare games
by it too, and those should not move more often.

Code anchors: `crates/endzone-core/src/director/config.rs` (`HysteresisConfig`, `eased_barrier`), `director/mod.rs`
(`just_left`, `required_for`), `replay/mod.rs` (`quick_returns`). Numbers: [EVAL.md](../EVAL.md#baseline-refresh-for-more-switches-2026-12-31).

## Update (2026-12-31): the user's multipliers on sports and teams (ez-085)

Requested by Spectra: a number per sport and per team that turns its games up or down for the director. Settings →
Multipliers has one for each of the eight sports, and a list of teams the user picks. Each goes from 0× to 3× in
steps of 0.25, and 1× is the default.

```
final score = FeatureScore × sport multiplier × team multiplier
```

- **It multiplies the finished score,** after the additive bonuses. So it is not one more factor beside
  `SportBaseWeight`, which leaves the bonuses alone: 0.5× on a favorite team's game halves its favorite bonus too. A
  user who sets a number on a favorite wants that number to win.
- **Sport and team multiply.** A 2× team in a 0.5× sport is at 1×, and the range of the product is 0× to 9×. A 0× sport
  stays out whatever its teams have.
- **Two teams with a number:** the higher one counts. A team the user wants to see is worth watching whoever it
  plays, and the order of home and away must not matter. A team at 1× has no number of its own, so 0× against such a team
  is 0×. On a fight card the two sides are the fighters of the bout that is on, as for favorites.
- **With every multiplier at 1× nothing changes.** The product is exactly 1, and the breakdown leaves the field out of
  its JSON, so snapshots, replay reports and the eval baselines are the same bytes as before.

**Points that are compared with a score scale too.** A switch needs 22 points over the featured game right after a
cut, and 4 from 45 s on (ez-082, above). With every game at 0.25× no game could ever lead by 22, and at 3× a lead of 8
would be enough. So these are multiplied by the multiplier of the game they are measured against:

| Points | By the multiplier of |
|---|---|
| Switch barrier, whole or eased, also for the return guard, a replay's way back, a pin's suggestion and the dwell meter | The featured (or pinned) game |
| `min_feature_score` | The challenger itself: it asks whether the game is worth featuring at all |
| The margin of 1 + n | The game with the highest score |
| `enter_lead`, `exit_lead` and `min_score` of Focus | The featured game |

The same number on every game therefore gives the same cuts and the same layouts as 1× on every game. Only the
differences count.

**0× is "only when nothing else is on".** It is a last resort, not a ban, so the stage is never empty:

- The game never passes the filter, whatever its favorite bonus or the must-feature setting says. It comes last in
  the fallback, and last in the first pick.
- A big moment in it does not cut in. At any other number big moments cut in as before: a user who turns a sport
  down still sees the touchdown.
- A 0× game on the stage gives way to the first game that can take over. Its barrier is 0. It is an ordinary cut
  otherwise, so it waits for play to stop (ez-058) and a click still holds.
- The user's own choices come first. A pin and a click feature a 0× game as they do any other.

**What does not know the multipliers.** The swap margin of the phone's small slots is the same for every score. The
order of the games on Live, the game a frozen tile is handed to, and which stream a game gets are about the games
themselves and stay as they are. The play-by-play polls do follow the scores: the three games that matter most come first,
so a game turned far down is read less often.

**Limits.** Values are clamped to 0–3 in `Prefs::sanitized` and again in `MultiplierConfig::for_game`; what is not a
number is 1×. An unknown sport is dropped, a team counts once, and 40 teams is the most.

Code anchors: `crates/endzone-core/src/director/config.rs` (`MultiplierConfig`), `director/score.rs`
(`FeatureBreakdown::times`, `avoided`), `director/inputs.rs` (`user_multiplier`), `director/mod.rs` (`barrier_over`),
`director/auto_layout.rs` (`leader_multiplier`), `session.rs` (`Prefs::sport_multipliers`), `director/tests/multipliers.rs`,
`src/lib/multipliers.ts`.
