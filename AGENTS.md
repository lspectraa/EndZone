# AGENTS.md — EndZone project rules

EndZone is a local, ad-free "whiparound" multiview desktop app for college football. The user adds
their own streams (the app ships with **none**). A deterministic director picks the featured game
by its FeatureScore (ADR-010), cuts to big moments before the delayed stream shows them
(ADR-011), enlarges it, moves audio to it and explains why ("Why we're here"). Games in a commercial break mute under a lower-third "back after break" band, with the
stream still visible.

## Hard rules (portfolio-safe rails) — never break these

1. **No real names or marks in what we write; team logos from the feeds are on.** Real team names
   and team logos delivered by the data adapters at runtime are allowed and shown by default (ADR-003
   amendment, 2026-11-17): no opt-in, no gating. The shell caches logos locally and the webview
   loads them only from that cache; the monogram is the fallback when a logo is missing or fails.
   Everything we author stays fictional: no real network, league, conference or team names or
   marks in UI copy, code, fixtures, demo data, tests, screenshots or docs examples, and no logo
   image files in the repo. Use fictional schools only (Lakeshire, Ember Ridge, Coldwater Tech/CWT,
   Ironwood State/IWS, …). Hosts in examples (fixture logo URLs too) are `example.org` /
   `example.com` / `example.net`.
2. **Ship no sources.** No stream lists, add-on URLs, catalogs, M3U lists, channel lists or
   scrapers. First run has an empty sources list and the notice
   "Only add sources you're authorized to use."
3. **Add-on client streams:** support `url`, `ytId`, `externalUrl` only. Refuse/ignore `infoHash`
   (peer-to-peer) and usenet results. Never start or talk to any torrent engine or a local
   streaming server. No third-party account login, no reading another app's tokens or storage.
4. **Generic labels only:** "Add-on manifest URL", "Antenna tuner", "HLS stream URL",
   "Provider window", "Local tuner". No piracy or sports-add-on names in UI, code, docs or tests.
5. **Never play or bypass DRM.** Protected services are "Provider window" tiles (`externalUrl`,
   remote-control mode) with data-only break detection. No frame capture from them.
6. **Data:** CollegeFootballData (CFBD) is the default adapter; the user supplies their own API
   key, stored locally, never committed, never logged (use `Secret`/redaction helpers). The
   ESPN site API adapter is opt-in, off by default, labelled "personal use only".
7. **Clips:** YouTube IFrame embeds + link-out only (min 200×200, at most one autoplaying player).
   **News:** RSS headlines + link-out only, never article bodies. No bundled channel/feed lists
   in runtime data; suggested feeds may only appear in docs.
8. **No live network calls in tests.** Use recorded/synthetic fixtures with fictional names.
9. No telemetry or analytics. No LICENSE file (the owner decides).
10. CI: one Linux workflow, `pull_request` trigger only (opened, synchronize, reopened,
    ready_for_review), drafts skipped. Never add `push`, `schedule`, `workflow_run`,
    `pull_request_target` or other triggers.

## Architecture (short)

- Multi-sport boards are intentional. The college board is the only built-in scoreboard.
  Extra boards use paths the user types in settings (generic names only; no league slugs in code).
- `crates/endzone-core` — pure Rust, no Tauri/webview/network deps. Models, data adapters
  (request descriptors + JSON parsing), polling budget, director (every tunable in
  `director/config.rs`; timing bounds next to their config as `MsBounds`), break detector,
  scorebug matcher, watermark reader (learns the broadcaster's mark from the stream at
  runtime; never ship templates of real marks), sources (URL validation, add-on
  client, M3U, tuner lineup, auto-match), demo slate, engine (one tick = data → breaks →
  director → UI snapshot), replay harness + `replay` binary.
- `src-tauri` — thin Tauri 2 shell: commands, events, settings store, HTTP fetch, polling loop.
- `src/` — React 19 + TypeScript UI. Player abstraction (`src/players`), theme tokens
  (`src/theme`), components. Talks to the shell through `src/bridge`; in a plain browser (dev,
  tests) it falls back to an in-browser demo driver.

See `docs/ARCHITECTURE.md` and `docs/adr/`.

## Commands

```sh
# Rust (cargo lives in ~/.cargo/bin)
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo run -p endzone-core --bin replay -- --help
cargo build -p endzone            # Tauri shell (debug)
scripts/smoke-xvfb.sh             # headless shell smoke test (after a custom-protocol build)

# Frontend
npm run lint
npx tsc --noEmit
npx vitest run
npm run build
npm run screenshots               # docs/screenshots at 1440x900 + 1280x800 + layout audit (needs Chrome)

# App
npm run tauri dev
npm run tauri build -- --debug --no-bundle
```

## Conventions

- Keep logic in `endzone-core`; the shell only wires it up. New decision logic needs unit tests.
- Time inside the core is a simulated/injected clock in milliseconds (`Millis`); never call the
  system clock from core logic.
- Captions use numbers from data only. `CaptionWriter` is an optional future phrasing hook; no
  LLM is called anywhere.
- Theme everything through CSS custom properties in `src/theme/`. No hard-coded colours in
  components.
- Accessibility is a feature: keyboard map, `aria-*`, reduced motion, AA contrast.
- Don't leave dev servers, watchers or the app running.
