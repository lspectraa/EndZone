# ADR-006: Deterministic, explainable director

**Status:** Superseded by [ADR-010](ADR-010-featured-game-algorithm.md) · 2026-11-22 (accepted
2026-11-14)

> **Superseded.** The leverage scorer, sensitivity, minimum dwell, switch cost, red-zone lock
> and this reason taxonomy were removed and replaced by the FeatureScore algorithm in ADR-010.
> The principles below still hold and carry over: deterministic decisions that replay from a
> fixture, numbers in captions only from data, no LLM in the loop, never feature a commercial,
> and the stream-delay and score-in-flight holds. The rest of this record is kept as history.

## Context
The director must be cheap, testable and explainable, and must never spoil a play or feature a
commercial. LLMs are only acceptable for phrasing, outside the hot loop.

## Decision
- **Scorer:** per game, weighted signals from data: red zone / goal-to-go, win-probability swing
  over the last N plays, closeness × time left, upset leverage (pregame vs in-game WP), just
  scored, plus static boosts (ranked teams, favourites). Output: a 0–100 leverage score and the
  dominant reason.
- **Selection rules:** sensitivity 1–7 scales the switch margin (hysteresis); minimum dwell
  (default 20 s); red-zone lock (don't cut away mid-drive in the red zone); never feature a tile in
  LIKELY_BREAK/BREAK; leave a featured game at score/PAT before the kickoff break; hold each cut
  until the target tile's stream delay has elapsed since the triggering play; manual pin pauses
  the director for that tile and turns suggestions into toasts; director off → toasts only.
- **Reason taxonomy:** Red zone, Win-prob swing, Close & late, Upset alert, Just scored, Pinned by
  you. Each has a colour and an icon.
- **Captions:** deterministic 3 lines (kicker, headline ≤ 70 chars, context), numbers only from
  data. An optional `CaptionWriter` trait exists for a later phrasing pass; no LLM is called.

## Consequences
All decisions replay identically from a fixture, so the replay harness can score them.

## Addendum (2026-11-16): baseball leverage

The baseball signals follow the same rules as football's. Every input comes from the scoreboard
and is deterministic. A baseball signal is 0 for football (and the reverse), so the football
eval is unchanged on every seed.

- **Scoring position** (weight 50) is baseball's red zone, scaled by the chance a run scores
  from the base/out state and by how late and close the game is. It names the
  `ScoringPosition` reason, skips the switch cost like a red-zone challenger, and holds the
  same lock (≥ 0.3) until the half ends or a run scores.
- **Close and late** uses baseball's definition: the 7th or later, with the batting team
  leading by one, tied, or with the tying run on base, at bat or on deck.
- **Walk-off** (30) and **pressure** (20: a full count with runners on, or the tying or
  go-ahead run up in the 7th or later) add leverage. A walk-off spot counts as imminent
  (≥ 0.9). So does a scoring-position spot of 0.7 or more.
- **No-hit watch** (30, `NoHitter` reason) covers a team still hitless in the 6th or later, and
  it rises each inning. A perfect
  game ranks higher. It was a user toggle, because some viewers treat a no-hit bid as a spoiler.
  Since 2027-01-01 (ez-089, Spectra's decision) it is always on.
- **Captions** read inning, outs, runners and count ("LKS runners on 2nd & 3rd, 1 out · down 1
  · Bot 8th"). Each baseball caption also carries a spoiler-safe twin with no score, margin or
  win probability, for the UI's spoiler-free mode (spoiler-free mode was removed on 2026-12-10).

The baseball eval gates this suite on its own baseline (docs/EVAL.md).
