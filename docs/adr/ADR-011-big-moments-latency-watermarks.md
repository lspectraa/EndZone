# ADR-011: Big moments, stream latency, tunable intervals and watermark detection

**Status:** Accepted · 2026-11-23 · amends [ADR-010](ADR-010-featured-game-algorithm.md)

## Context

Spectra tested the FeatureScore director live and reported two problems: a touchdown or goal in
a game that wasn't featured never caused a cut, even when the data feed reported it before the
delayed stream showed it; and the commercial-check and data-poll intervals couldn't be tuned.
A third request came later: replace the watermark stub so highlights and replays are really
detected, and make the algorithm adjustments the spec ties to them.

### Root cause (base 3acc113)

A scoring play was traced end to end: scoreboard / play-by-play diff → slate event → engine →
director → snapshot → UI. The pipeline after the director was fine: a decision that is made
reaches the featured tile and the PGM view. The decision was never made, for five reasons.

1. **No scoring-event input in the FeatureScore.** `Engine::route` (engine.rs ~499–547) sent
   `SlateEvent::Score` only to the break detector. The director read `Slate::last_score` in
   three places (director/mod.rs ~1009, ~1092, `score_in_flight` ~1279), and all three *hold*
   the featured game. Nothing pulled a cut toward the game that scored. ADR-010 removed the old
   director's `just_scored` signal and its imminent-score cut, and nothing replaced them; EVAL
   shows football scoring plays caught live falling 74.7% → 59.7% with that change.
2. **The scoring game's score dropped as it scored.** `dead_ball_after_score` (mod.rs ~661;
   situations.rs ~324) switches off red zone, goal to go and 4th down on the play after a
   score, so the one game with a big moment lost its 35–45-point trigger on that tick.
3. **The only "just happened" cue couldn't clear the bar.** RecentSwingBonus is 10–15 points
   against a 22-point barrier (stickiness 10 + margin 12), and it needs a win-probability
   history that football scoreboards don't keep (slate.rs ~397–410).
4. **The lookahead ignored scores, and there was no lead to use.** AnticipationBonus covers
   P1–P3 triggers only (mod.rs ~780–799, score.rs ~129–135). A score already in the data that
   the stream hadn't shown earned nothing. With `delay_ms = 0` (the default for provider
   windows and for decoded streams until their delay is read), the fresh view equalled the
   stream view: there was no default stream latency.
5. **Unsynced decoded streams were muted out of moments.** `clock_ready` was false for a decoded
   stream until its delay was learned (engine.rs ~629–656), which cleared every trigger. Linux
   has no system OCR, so a decoded tile could stay unsynced for good.

Not the cause: pin, director off and manual feature (they win, as they should), the BREAK filter,
the win-probability and leverage stubs (they add points; they don't suppress), and the watermark
stub (it scaled every decoded tile without a scorebug by the same 0.75).

## Decision

### 1. An explicit big-moment path (`director/moments.rs`, `Director::moment_step`)

- **Detection.** The slate's score log (scoreboard diffs and play-by-play scoring plays) now
  carries the points and the score after each change. `moments::detect` turns each change into
  a `BigMoment` (touchdown, field goal, safety, goal, home run, run, basket) with go-ahead,
  tying and walk-off flags. The same score logged twice within 45 s (the board, then the play)
  is one moment. Play-by-play and last-play text also raise non-scoring exciting plays
  (ez-048): interception, fumble, blocked kick, turnover on downs, 4th-down stop, big sack,
  explosive play, triple play, red card. A pick-six stays a touchdown. Skipping a mid-game interception does not mark a later touchdown on the same side as already handled.
- **Tiers.** Football: a lead change in overtime or the final 2:00 is tier 1; another lead
  change or touchdown tier 2; a field goal or safety tier 3 (`football_field_goals`). A
  takeaway or blocked kick in that same late window is also tier 1; other takeaways tier 2;
  a big sack, 4th-down stop or explosive play tier 3. Hockey:
  any overtime goal and a late lead change tier 1, other goals tier 2. Baseball: a walk-off or a
  lead change from the 9th tier 1, a home run or a lead change tier 2, a late run in a close game
  tier 3; early runs that don't touch the lead are not big moments. Basketball: only lead
  changes count, tier 1 with 2:00 or less left, otherwise tier 2.
- **Scheduling against stream latency.** A moment at data time `at` reaches its stream at
  `air = at + delay`. The cut is scheduled for `air − pre_roll` (10 s, never before the director
  saw the moment), so the viewer sees the play, not just the celebration. Since ez-082 it counts from
  the start of the play instead ([update](#update-2026-12-31-ten-seconds-before-the-play-ez-082)). A moment the director
  learns of after `air` still cuts, up to `air + late_window` (30 s), and is logged as late.
- **Preempt with guards.** A due scoring moment cuts past the hysteresis. A non-scoring exciting play cuts only when it is decisive (tier 1); otherwise it holds the featured game and keeps its label (ez-048). A pin, director off or a click
  in the last hold turn it into a suggestion toast. The target must be cut-eligible (never a
  BREAK or LIKELY tile). A score still reaching the featured stream holds the cut (+6 s grace).
  A hold lets only a strictly stronger tier through. A featured game in its own decisive spot
  (P1 or P2, `protect_situation_tier`) is left only for a tier-1 moment. A featured game in
  BREAK is left at once.
- **Anti-thrash.** One moment per tick: the strongest tier, then the one that airs first, then
  the higher FeatureScore, then the lower tile. A second moment waits behind the first one's
  hold; it is cut late if its window is still open, otherwise logged as missed.
- **Hold.** After a moment airs, the director stays on that game for `hold_ms` (15 s, Settings
  → Timing). Normal cuts wait for the hold; a likely break waits too; a break still forces a
  leave. The featured game's own moment extends its hold the same way.
- **Explanation.** The rail row reads "Live — QHU touchdown · coming up" until the moment airs,
  the toast reads "Switched early to … — Go-ahead touchdown coming up on this stream", and the
  dwell reads "big moment, holding Ns". Every moment is logged (`MomentRecord`: cut before air,
  cut late, cut into a replay, held on the featured game, suggested, missed), and the replay
  harness counts them.

### 2. Stream latency (`Engine::stream_delay`, `LatencyConfig`)

A tile's own delay is used when it is known: locked by the user, measured from the picture
clock, or non-zero. Otherwise the default stream delay from Settings applies (0–180 s, default
0, the old behaviour). The learned or locked `Tile::delay_ms` is never overwritten, so the
picture estimator stays the only estimator. The same delay drives the director's views, the
break detector's timing and the board the tile shows. `clock_ready` now asks whether the delay
is known, so a big moment on an unsynced decoded stream is scheduled with the default delay
instead of being dropped.

### 3. Imminent signals (`ImminentConfig`, `score::imminent_bonus`)

A scoring chance adds a small FeatureScore bonus and leaves the barrier alone: goal to go +10,
red zone or 4th down in range +5, baseball runner in scoring position +6, close and late +4,
hockey power play +8 (its input is read since ez-059). A half-barrier variant was
tried and dropped: it raised churn more than it raised red-zone coverage.

### 4. Tunable intervals (Settings → Timing)

| Setting (prefs key) | Default | Bounds | Replaces |
|---|---|---|---|
| Commercial check `breakCheckMs` | 1 s | 0.25–5 s | the shell loop's `TICK = 1 s` and the tile sampler's fixed 1 s |
| Scoreboard poll `scoreboardPollMs` | 15 s | 5–120 s | `BudgetConfig::default()` in `LivePoller` |
| Play-by-play poll `playsPollMs` | 15 s | 5–120 s | same |
| Big-moment hold `bigMomentHoldMs` | 15 s | 0–120 s | (new) |
| Default stream delay `defaultStreamDelayMs` | 0 s | 0–180 s | (new; unknown delay was 0) |
| Watermark confidence `watermarkConfidence` | 0.70 | 0.50–0.95 | (new; see 5) |

Each bound lives next to its config (`MsBounds`), each stored value is clamped and falls back to
the default when missing or unreadable, and `save_settings` applies all of them to the running
engine and poller without a rebuild. The shell loop sleeps `min(commercial check, 1 s)`, and
the engine drops a frame that arrives before its tile is due.

### 5. Watermark detection (`breaks/watermark.rs`) and the highlight rules

The stub is gone: `WatermarkSource` and `Candidate::watermark_on_screen` were deleted.

- **What is read, per sampled frame.** (a) A REPLAY, HIGHLIGHT(S) or LIVE word in the top 35% or
  bottom 30% of the picture, on a plate that held still since the previous frame. The system
  text engine's words are used when the shell sent them (Windows, macOS); otherwise the
  built-in bitmap reader reads the same bands. Matching allows one wrong letter in REPLAY and
  two in HIGHLIGHT(S); LIVE must be exact. (b) The broadcaster's network mark: a compact corner
  graphic that holds still for 5 frames while the scorebug is up (the scorebug's own box left
  out) is learned, then scored on every frame by masked normalized correlation (0.45 → gone,
  0.8 → there). A learned mark that goes missing for 4 frames while the scorebug is still up was
  part of the picture and is forgotten. Nothing is learned from a frame without the scorebug,
  so a commercial can't teach a mark. No templates of real marks ship.
- **Confidence and hysteresis** (`WatermarkTracker`, `WatermarkConfig`). Each cue keeps a running
  confidence (newest frame weighted 0.5). A state is reported once its confidence reaches
  `enter` (0.7, Settings → Director) and has been wanted for 1 s, and is kept until its
  confidence falls below `exit` (0.4, always at least 0.1 under `enter`). One odd frame never
  flips it, and alternating reads never build enough confidence. With no frame for 5 s (or
  three commercial-check intervals), the state is Unknown with confidence 0.
- **Classification** (SPEC §2.5, §3.8, §7). Break detector off the board → non-content. No
  frames (provider window, embed) → unknown. A REPLAY or HIGHLIGHT tag → highlight, even with
  the scorebug up. A LIVE tag or the scorebug → live play. No scorebug with the network mark up
  → highlight. No scorebug with the learned mark gone → non-content (smoothed like any other
  class; only a break from the detector applies at once). Anything else → unknown.
- **The highlight discount** comes from this signal: a highlight scores ×0.55 (Settings →
  Director), and the additive bonuses (favourite, anticipation, swing, upset) are not
  discounted. The rail and toasts say "Highlight — …".
- **No thrash when a replay starts or ends.** A replay on the featured game is "content
  degraded" (SPEC §4.4), but it waives the barrier only after it has lasted 8 s
  (`replay_waiver_ms`): an in-game replay is part of the broadcast, a highlight package is not
  live action. A lost picture (unknown) still waives at once. While the featured game is on a
  replay, a challenger must also be within the barrier of the featured game's live-picture
  score (`replay_rebound_guard`), so the end of the replay can't cut straight back.
- **Big moments and replays.** A hold that would end while the held stream shows a replay
  (usually the replay of the moment) runs on until the stream is back to live play, at most
  20 s past the hold (`replay_hold_max_ms`); the dwell reads "holding through the replay". A
  late cut that lands on a replay is logged as `cut_into_replay` and toasts "replay of the …".
  When two tiles carry the moment's game, the cut goes to the one on live play, then the one
  that airs first.
- **Break cue.** A REPLAY, HIGHLIGHT or LIVE tag on screen keeps a missing scorebug from
  counting as a commercial. The network mark alone does not (SPEC §2.3: some channels keep it
  through non-game segments). *Superseded by the 2026-12-05 update below: the detector now has
  an explicit highlight path, and a mark seen to leave for commercials counts for up to 30 s.*

## Product contracts

Kept: never feature a BREAK tile, never cut to a LIKELY tile; director off, pin and a manual
feature win over automatic cuts; the same inputs give the same decisions; captions print only
numbers from data; audio follows the director while it is on.

Changed (each is the fix, or a direct consequence of it):

- **Big moments preempt the hysteresis.** A scoring play in another game cuts past stickiness +
  margin, inside the guards above.
- **The featured game's own score holds longer:** until it airs plus the big-moment hold (15 s),
  instead of the 6 s grace.
- **A click turns big moments into suggestions for one hold** (it used to win until the
  hysteresis moved on).
- **An unsynced decoded stream can win the feature on a big moment**, scheduled with the
  default stream delay.
- **The default stream delay changes the break detector's and the board's timing** for tiles
  whose delay is unknown (default 0 keeps the old behaviour).
- **A replay on the featured game no longer waives the barrier at once** (8 s), and a held
  stream on a replay keeps the hold up to 20 s longer.

## Interpretation decisions (added to ADR-010's list)

12. **A score is a moment, not a trigger.** Big moments are a separate step before the
    hysteresis, not a SituationScore reason, so the SPEC's FeatureScore arithmetic is unchanged
    and the rail stays comparable.
13. **Imminent signals are bonuses.** "Raise priority without hard preemption" is an additive
    bonus; the barrier is untouched.
14. **The network mark is learned, not configured.** The spec says "a known network watermark";
    knowing it from the stream keeps real marks out of the repo.
15. **A tag beats the scorebug.** Many broadcasts keep the scorebug over a replay and add a
    REPLAY tag, so the tag decides.
16. **Sustained before switching.** The spec smooths classification over 1–2 s and asks for
    "sustained absence" before a highlight; the replay waiver applies the same idea to the
    switch itself.

## Consequences

- Football (24 seeds): scoring plays caught live 59.7% → 90.5%, seen 64.4% → 93.9%, red-zone
  trips featured 77.2% → 90.1%, switches per hour 26.6 → 32.2, median dwell 94.1 s → 75.6 s.
  Baseball: runs caught live 48.8% → 75.5%, switches 16.2 → 18.0, dwell 121.8 s → 108.0 s.
  Both baselines were refreshed with the rationale in docs/EVAL.md; the hard rule holds on every
  seed.
- The replay harness can simulate the watermark reader (`ReplayOptions::simulate_watermark`,
  off by default so the baselines don't move). Over 24 seeds with it on: 32.1 → 29.0 switches
  per hour and 1,077 → 945 false mute episodes, for −0.2 pp scoring caught live and −1.0 pp
  red-zone trips (a tile on a replay is discounted).
- Limits: a translucent mark with little edge contrast may not be learned (*superseded by the
  2026-12-29 update below*); the built-in reader knows two pixel faces, so a stylised tag needs the system text engine; a replay is not linked
  to the play it shows (SPEC §9 lists metadata association as future work), so a hold extends
  through any replay on the held stream; spoiler-free mode does not filter the rail's or the
  toasts' reason text (true of every reason, before this change too) (spoiler-free mode was removed on 2026-12-10).

## Update (2026-12-05): a highlight is never a commercial

Requested by Spectra on 2026-12-05. Before, a missing scorebug was dropped only while the
*smoothed* watermark state was a tag. That left gaps: a network-mark highlight with no tag
(the rail already said "Highlight") counted misses and went "back after break" after 8 s; at a
fast commercial check (250 ms) the tag's 1 s settle let enough misses through to confirm a
LIKELY; and a black frame or silence between two replays confirmed a LIKELY at once.

The break detector now has an explicit highlight path (`BreakDetector::on_highlight_sample`,
`HighlightCue { tag, mark, on_frame }`). The engine builds the cue for every picture sample
without the scorebug, from the frame's own read first (so the first frames of a replay count
before the smoothed state catches up) and the smoothed state where the frame says nothing.

- **LIVE and LIKELY:** a highlight sample is not a missing scorebug. The miss run resets, the
  state stays, `bug_on_screen` turns off (so the director scores the highlight, `×0.55`, as
  before) and black-frame / silence hints are ignored until the scorebug is back. A LIVE tag
  still just drops the sample.
- **The network mark alone** is a cue only on a stream where the mark has been seen to leave
  for a commercial (`WatermarkTracker::mark_leaves_for_breaks`: gone on at least 3 commercial
  samples, and on at least as many as it stayed up), and only for
  `BreakConfig::network_highlight_max_ms` (30 s) after the scorebug was last on screen. A
  restreamer's watermark, a channel that keeps its bug on ads, or an edge graphic learned as the
  mark never qualifies, so those streams keep the old rule. The first highlight on a stream,
  before any commercial, is also judged by the old rule.
- **BREAK:** a REPLAY/HIGHLIGHT tag together with a trusted network mark, both read on the same
  frame, two samples in a row, brings the tile back ("replay on screen 2/2"). A tag alone (a
  promo in the pod) or the mark alone does not. The director still waits for a scorebug sample
  before featuring the tile (`return_confirmed`).
- **Halftime, intermission, delay and final** ignore highlights; the halftime show has plenty.
- `mark_picture_off` ("the game is not on") is skipped for a frame with a highlight cue.

## Update (2026-12-29): see-through network marks (ez-047)

Requested by Spectra on 2026-12-26: network marks are often semi-transparent, and highlights under
them were called commercials. The highlight path above was right but had nothing to go on there. A
mark was learned only when its pixels held within 18 grey levels between samples and stood out by
more than 48; under a see-through mark the picture moves, so its pixels do too. On synthetic
broadcasts a 30% mark was never learned, and a 45% one only sometimes.

`breaks/watermark/see_through.rs` is a second way to learn and read the mark, beside the first:

- **What holds is the outline.** From the picture into a light letter it gets lighter on every
  frame. While the scorebug is up, each sample in which a corner moved votes on every pair of
  neighbouring pixels there. After 16 samples the pairs that kept their direction form shapes, and
  a shape must then be on 5 of the next 6 samples. So a mark is learned in 22 samples with a moving
  picture (about 25 s of play), against 5 for a solid one.
- **The score** is how many of the outline's steps go the right way: near 1 with the mark up at any
  opacity, near 0 on any other picture. At or below 0.25 the mark is gone, at or above 0.55 it is
  there. The clearer of the solid and the see-through reading is the frame's `MarkRead::network`.
- **Same rules after that.** Learning only under the scorebug, `mark_leaves_for_breaks`, the 30 s
  limit, a tag plus the mark to end a commercial: none of it changed. A mark missing on more than a
  third of the samples with the scorebug up is dropped, and the search starts again.
- **Cost.** The search runs for 60 samples, then rests for 60, 120, 240 and at most 480. It ends
  with the first mark it finds, and the search for a solid mark ends with it.

One fix to the solid reading: a picture that is light where the mark is dark correlates below zero,
and that was read as "not scored". The engine then used the smoothed state, usually "mark up", so a
commercial could be taken for a highlight for some seconds. It now reads as gone.

Limits: a white mark on a white picture (snow, a blown-out sky) can't be seen, and those samples
count as gone. A mark that moves, spins or changes shape is not learned. When a restreamer's mark
stays up through commercials, the stream's mark is not trusted, even if the network's own leaves.
The numbers are in [EVAL.md](../EVAL.md); all of them are from synthetic frames.

## Update (2026-12-31): ten seconds before the play (ez-082)

Requested by Spectra: "ensure the game switch for exciting moments happens at least 10 seconds before the exciting play
is set to begin". The pre-roll above was 10 s before the *score's time in the feed* reached the stream. That is the snap
only where football has play-by-play, and there one tick made it 9 s. Everywhere else it is the poll that found the
score, so the cut landed up to 20 s after the play had started.

**When a play starts** (`BigMoment::starts_at`).

- Football play-by-play carries the snap. That is the start.
- A board only says the score came after the board before it (`LastScore::seen_without`). The start is then taken as
  `play_ms` (12 s, an assumption) before that earlier board: the earliest it can have been. With 15 s polls the cut can
  be up to 42 s before the board's own time for the score, and the hold keeps the game on until the play is over.

**What lands in time.** `BigMomentConfig::MIN_LEAD_MS` (10 s) is the promise, counted on the viewer's own stream: data
time plus that tile's delay.

| | Before | Now |
|---|---|---|
| Big-moment cut, `pre_roll_ms` | 10 s before the score's time in the feed | 15 s before the play starts, never under 10 |
| Auto's Focus, `AutoFocusConfig::lead_ms` | from 20 s before | from 30 s before, and never started in the last 10 s |
| Cut for a situation, waiting for play to stop | up to 25 s, whatever the other game did | ends 15 s before the other game's next snap |
| Another game's big moment while Auto shows one game alone | after the settle time and the 20 s hold | 15 s before that play at the latest |
| A hold, with the next big play known | runs its 15 s | ends once its own play has been on for 6 s, if that is in time for the next |

The 5 s on top of the ten cover the one-second tick, drawing the switch, and a measured delay that is a little off.

**No flapping.** An early cut puts the game on screen longer before its hold ends, and the switch barrier eases with time
on screen (ADR-010, ez-082). So after a big-moment cut it eases from the start of the play, not from the cut.

**What it cannot do.**

- The feed has to know first. It has a play's result when the play is over and the next poll has read it, 8 to 23 s
  after the snap. So a stream needs to run about 20 to 35 s behind the feed. Closer than that, the director cuts as
  soon as it knows, as before, and Auto leaves the layout alone. Faster polls (Settings → Timing) gain up to 10 s.
- The featured game's own big play still airs first. So does a stronger or equal one that is being held, and a game in a
  commercial is never cut to.
- A situation (goal to go, the two-minute drill) says that a big play *could* come. Football's next snap is then the one
  in the feed, or 24 s after the last. No other sport has a time for the next play, and neither does a football game
  whose play-by-play has not been read, so there the cut goes as early as the situation is known.

The measurements are in [EVAL.md](../EVAL.md#how-long-before-the-play-2026-12-31).
