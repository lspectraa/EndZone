# ADR-009: One engine for live, demo and replay

**Status:** Accepted · 2026-11-14

## Context
The app must be fully usable with zero sources and no network, and the director needs an eval
harness. Writing a separate scripted demo (like the mockups) would drift from real behaviour.

## Decision
`endzone_core::engine::Engine` consumes a stream of data updates (scoreboard snapshots and plays)
on an injected clock and produces a `UiSnapshot` each tick (games, tiles, break states, featured,
caption, director score list, toasts). Three drivers feed it:
- **Live:** the shell's polling loop (the ESPN adapter; a CFBD adapter too until 2026-12-16).
- **Demo:** a synthetic fictional slate (`demo::slate`) replayed on a simulated clock.
- **Replay:** the `replay` binary feeds a recorded slate (the built-in synthetic one, or a fixture
  JSON) and scores the decisions. The offline CollegeFootballData importer was removed 2026-12-17.

In a plain browser (Vite dev, tests) the UI uses a small TypeScript demo driver that plays a
timeline exported from the same engine (`src/demo/timeline.json`).

## Consequences
Demo mode exercises exactly the code that runs live. The browser fallback is a recording, so it
can't diverge in logic, only in freshness (regenerate with the replay binary).
