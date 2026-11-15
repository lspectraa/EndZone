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
