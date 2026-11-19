# ADR-007: Hybrid break detector (data prior + scorebug confirmation)

**Status:** Accepted · 2026-11-14

## Context
Media timeouts aren't logged as plays. Breaks follow natural stoppages (kickoff, score/PAT, change
of possession, quarter end, team timeout, the Q2/Q4 2:00 mark) and run 2:00–3:20 (halftime ≈ 18
min). Data alone sees breaks late; the on-screen scorebug disappearing is the best video cue.
DRM tiles can't be inspected.

## Decision
Per-tile FSM: `LIVE → LIKELY_BREAK → BREAK → LIVE`.
1. **Data prior (every tile):** a stoppage puts the tile in LIKELY_BREAK; no snap for ≈ 45 s →
   BREAK; the next snap (shifted by the tile's stream delay) → LIVE.
2. **Scorebug confirmation (unencrypted tiles only):** a pure function over downscaled grayscale
   frames: normalized template match inside a user-drawn box. Missing 3/3 samples → BREAK, back 2/2
   → LIVE (often before the next play reaches the feed).
3. **Boundary hints:** a black frame or silence while LIKELY → BREAK immediately.
4. Low confidence never goes beyond LIKELY (no mute). Confidence and plain-words evidence are
   exposed ("94% sure · scorebug gone 3/3 · no snap 47s").
5. Countdown seeded from pod length; shows "Back any moment" instead of going negative.
6. Manual overrides "It's back" (B) and "Not a break" (N) are logged as labelled examples for the
   replay harness.

## Consequences
DRM/provider tiles return late (data-only) and the sources panel says so. Frame sampling for the
scorebug requires access to decoded frames (hls.js canvas readback or mpv screenshots).

## Addendum (2026-11-16): baseball stoppages

Baseball has no snaps and no play feed. The slate reads cues from consecutive scoreboard
boards, and any movement in the count, outs, runners or score counts as a pitch, which clears
a stoppage the way a snap does.

- **Half-inning end** (the third out, or the half flipping): prior 0.95, pod 2:15. A data-only
  tile calls the break after 20 s with no pitch, sooner than football's 45 s, because the third
  out is an explicit cue. On a decoded tile the scorebug decides, as before.
- **Pitching change inside a half**: prior 0.8, pod 2:05. A toggle turns it off for broadcasts
  that stay on the air.
- **Review**: an on-air hold. The tile goes LIKELY with the chip showing but never mutes, and
  the next pitch clears it.
- **Mound visit**: not a stoppage.
- **Weather delay**: `BreakState::Delay`, muted, with a lower-third band "Back when play
  resumes" and no countdown. It respects the stream delay going in and coming out.
- **Postponed**: handled like a final (final card; the user decides).

A run never takes the football try/score path. Inning numbers are not halftimes.

Decoded baseball tiles have no game clock to line up against, so the picture can't learn their
stream delay; the user sets it per tile.

## Update (2026-11-18): finals stay until the user decides

Approved by Spectra on 2026-11-18. A final tile no longer closes itself after 10 minutes
(`FINAL_CLOSE_MS` and the pending-close path are removed). The final card offers Keep watching,
Swap in a live game and Remove tile; the director still never features a final. The audio rules
R1–R10 are unchanged, with one exception (R11): a final the user keeps watching is audible when
it holds the audio tile. `keep_stream` only applies to a final. If the final had the audio when
it went final, the UI follows `keep_stream` with `set_audio_tile` (audio-follow turns off);
otherwise Keep watching keeps the picture only.
