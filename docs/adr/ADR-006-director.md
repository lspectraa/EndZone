# ADR-006: Deterministic, explainable director

**Status:** Accepted · 2026-11-14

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
