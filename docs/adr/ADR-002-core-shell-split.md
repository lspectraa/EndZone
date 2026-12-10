# ADR-002: Pure Rust core crate, thin Tauri shell

**Status:** Accepted · 2026-11-14

## Context
The director, break detector and source parsing are the product. They must be deterministic,
unit-testable and replayable against recorded Saturdays without a webview or network.

## Decision
A Cargo workspace with two members:
- `crates/endzone-core`: models, data adapters (request descriptors + JSON parsing only, no HTTP
  client), polling budget, director, break detector, scorebug matcher, sources, demo slate, the
  `Engine` tick, and the replay harness (`replay` binary). Depends only on `serde`, `serde_json`,
  `thiserror`.
- `src-tauri`: commands, events, settings store, the HTTP client and the polling loop. It turns
  HTTP responses into core inputs and core snapshots into UI events.

Time in the core is injected (`Millis`), never read from the system clock, so a simulated clock
drives replay and tests.

## Consequences
- Almost all logic is covered by `cargo test` with fixtures.
- The shell stays small; swapping the UI or shell would not touch decision logic.
