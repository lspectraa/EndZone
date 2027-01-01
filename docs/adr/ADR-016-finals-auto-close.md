# ADR-016: Finals auto-close after 1:00

**Status:** Accepted · 2026-12-10 · defaults (a) and (b) open · amended by [ADR-019](../adrs/019-old-games.md) (2027-01-01):
a tile keeps its game when that ends, so this countdown starts on every tile and not only on one mapped by hand; a
called-off game closes too; the game's own stream leaves Sources; and a kept final closes after 12 hours.

## Context

A final used to stay on its tile until the user removed it. On a phone with the screen off, a
UI timer would not run. The engine clock is injected (ADR-002), so a deadline there is the same
on desktop, Android, demo, and tests.

## Decision

1. `FinalsConfig::AUTO_CLOSE` is 60_000 ms (one minute to 30). There is no settings control in
   this change. `src/lib/finals.ts` pins the same number.
2. The engine records `now + auto_close_ms` the first time an unkept tile is Final. Keep
   watching clears it. The game leaving Final clears it. A break-view flicker while the game is
   still Final keeps the same deadline.
3. The snapshot exposes `closes_at` and `close_total_ms`. `finals_due` lists tiles whose time
   has come. The engine does not unassign them. Replay never calls `finals_due`, so a replay
   does not take a final down.
4. The shell, after the live tick, unassigns each due tile, saves, and posts an info toast with
   the score. A final that was already final at startup is still dropped by the existing rule.
   A deadline is not restored after a restart. A kept final is. The app's Demo mode closes a
   due final on the demo clock by dropping its demo tile until the demo loops (added
   2026-12-11 in the review pass; it used to sit on 0:00).
5. The card shows the countdown, Keep watching, and Close now. Swap moves to the tile menu.
   When nothing is in play and nothing is in a commercial, the multiview shows "No games on
   right now" and Go to Home. A kept final still counts as a game on the layout.
6. The phone draws the desktop's card and kept tag (`FinalCard`, `KeptFinalTag` in
   `src/components/TileOverlays.tsx`), fitted in `src/styles/mobile.css` (ez-073, 2026-12-30). It keeps
   Close now on the smallest tiles, because a phone tile has no hover controls.

## Consequences

The user sees a final close unless they keep it. Android closes it while the webview is paused
because the Rust loop keeps the clock. The eval gate is unchanged because replay does not
unassign.

## Alternatives rejected

A timer in the webview misses a phone with the screen off. Persisting the deadline would resume
a partial countdown after a quit, which this decision does not do.

## Enforced by

Rust `final_closes_after_auto_close_ms`, `keep_stream_clears_the_deadline`,
`deadline_survives_status_flicker_but_not_unfinal`, `two_finals_close_on_the_same_tick`,
`replay_ignores_final_deadlines`, `a_kept_final_never_closes_on_its_own`,
`auto_close_bound_is_pinned`, `a_demo_final_closes_when_its_countdown_ends`; runtime
`expired_final_is_unassigned_and_persisted`, `kept_final_never_expires`,
`a_kept_final_is_still_there_after_a_restart`; vitest `FinalCard`, `multiviewState`, `Stage`
(no games on), `finals` (the pinned 60 000 ms) and `finalScreen` (the desktop and the phone).
