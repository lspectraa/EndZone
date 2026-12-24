# AGENTS.md — EndZone

Primary guide for every IDE and agent. Skills load from `skills/<name>/SKILL.md`. Do not pre-read this vault.

## Hard limits

1. No PR open, merge, or approve.
2. No fake tests. No secrets in files or chat.
3. Stop every server, watcher, or app this session started before finishing.
4. After a large change, run pre-review QA before reporting done (`docs/processes/pre-review-qa.md`). Do not wait to be asked. Also run it when asked. A large change adds a subsystem, public API, or schema, or implements a feature past a one- or two-file fix. Do not print the QA table on a small edit.
5. No default git checks. Use `git status` / `diff` / `log` only when comparing to an earlier version.
6. No pre-flight reading loops. For targeted work, go straight to code.
7. Docs are just-in-time. Read one specific note only when a subsystem is unfamiliar.
8. Default to parallel work. Independent reads, searches, edits, shell commands, and sub-agents run in the same turn. Launch sub-agents for independent workstreams instead of doing those streams serially inline. See `docs/rules/parallel-operations.md`.
9. An ADR is incomplete until every affected site has a short comment pointing at `docs/adrs/NNN-slug.md`.
10. If you delete application logic, report it before you finish as `## WARNING` plus a `---` rule. Do not silently remove branches, handlers, or helpers. See `docs/rules/report-deleted-logic.md`.
11. If you add a hardcoded user-facing string, magic string or number, or an inline mapping, report it before you finish as `## WARNING` plus a `---` rule. See `docs/rules/report-hardcoded-strings.md`.

## Product

EndZone is a local, ad-free "whiparound" multiview desktop app for the sports you follow. The user adds
their own streams (the app ships with **none**). A deterministic director picks the featured game
by its FeatureScore (ADR-010), cuts to big moments before the delayed stream shows them
(ADR-011), enlarges it, moves audio to it and explains why ("Why we're here"). Games in a commercial break mute under a lower-third "back after break" band, with the
stream still visible. A final closes itself 5 minutes after it ends, with a visible countdown, unless the user keeps
watching it (ADR-016). Spare multiview tiles show a headline list; it never takes a live
game's place, never counts toward the layout and never plays sound.

## Technology stack

- **Frontend**: React 19, TypeScript, Vite. Theme tokens are CSS custom properties in `src/theme/`.
- **Core**: `crates/endzone-core`, pure Rust (no Tauri, webview, or network deps).
- **Shell**: Tauri 2 in `src-tauri`. Android project in `src-tauri/gen/android`.
- **Phone UI**: `src/mobile` (Android app, or `?mobile=1`).
- **License**: GPL-3.0 (root `LICENSE`; `GPL-3.0-only` in `package.json`, the Cargo workspace, and `tauri.conf.json`). Bundled fonts keep their own licences in `src/assets/fonts/`.
- **CI**: `.github/workflows/ci.yml` on `pull_request` (opened, synchronize, reopened, ready_for_review); drafts are skipped; `docs/**` and `**/*.md` are path-ignored. Release workflow `.github/workflows/publish.yml` (ADR-013) on `workflow_dispatch` and `push` of `v*` tags; draft releases.
- **Rust MSRV**: 1.90 (`Cargo.toml` `rust-version`). CI installs Node 24.

## Project context

- The app ships with no bundled stream lists. The user adds their own. Team logos delivered
  by the data adapters are shown by default; the shell caches them locally and the webview
  loads them from that cache. The monogram is the fallback when a logo is missing.
- Protected services stay provider-window tiles (`externalUrl`, remote-control mode) with
  data-only break detection.
- The live data adapter is the ESPN site API (the CollegeFootballData adapter was removed
  on 2026-12-16). It needs no key. A video API key the user supplies is stored in the local
  settings file. The core types sensitive values as `Secret`.
- Clips are YouTube IFrame embeds and link-out (min 200×200, at most one autoplaying player). They come
  from public channel and playlist feeds, so they need no key; the video API key is optional. The
  built-in channels live in `crates/endzone-core/src/clips/presets.rs`; the user can edit or remove each.
- News (owner decision 2026-12-10, ADR-015): the app shows what a feed provides (headline, the
  publisher's teaser or description as plain text, thumbnail, date, author, categories) and
  opens the article in the system browser. The reviewed built-in feeds (ESPN and Yahoo Sports, Tier 1) live in
  `crates/endzone-core/src/news/builtin.rs`; each can be turned off, and users add their own.
  Feeds need no API keys. Feed pictures load through the shell's `ezimg:` cache. Every card and summary shows the feed's name.
- Tests use recorded or synthetic fixtures.
- Multi-sport boards are intentional. Every supported sport has a built-in scoreboard. With no
  favorite sports, EndZone polls all of them. A path typed in settings replaces that sport's
  board. Typed paths stay relative (`sport/league`).

## Architecture

- `crates/endzone-core` — models, data adapters (request descriptors + JSON parsing), polling
  budget, director (every tunable in `director/config.rs`; timing bounds next to their config as
  `MsBounds`), top-game ranking (`ranking/`, every number in `ranking/ranking.json`), break
  detector, scorebug matcher, watermark reader (learns the broadcaster's mark
  from the stream at runtime), sources (URL validation, add-on client, M3U, tuner lineup,
  auto-match), news (RSS/Atom parser, sanitizer, dedup, relevance, ranking, store, schedule; the
  built-in feed table), game detail (ESPN summary box score, leaders, scoring timeline), demo
  slate, engine (one tick = data → breaks → director → UI snapshot), replay harness + `replay`
  binary.
- `src-tauri` — thin Tauri 2 shell: commands, events, settings store, HTTP fetch, polling
  loop, the logo and news-picture caches (`ezlogo:`, `ezimg:`) and the news store file.
- `src/` — React 19 + TypeScript UI. Player abstraction (`src/players`), theme tokens
  (`src/theme`), components. Talks to the shell through `src/bridge`; in a plain browser (dev,
  tests) it falls back to an in-browser demo driver.
- `src/mobile` — the phone UI, chosen at boot. Which ≤ 4 tiles play is decided in the core
  (`director/slots.rs`, engine clock, Rust tests), switched on by the phone's `set_slots`
  command and shown from `snap.slots`; `lib/tileSlots.ts` only adapts that view.
- `src-tauri/gen/android` — the committed Gradle project, incl. the Kotlin media plugin,
  playback service and ML Kit OCR plugin (`app/src/main/java/app/endzone/desktop/`) and their
  JVM tests. Provider sign-in windows are desktop-only.
- Updates and releases (ADR-013, as in Texture Manager 2): `src/updater/` (check on launch and from
  Settings › Updates, banner), the desktop updater plugin (desktop only), the Android APK updater
  (`endzone-core/src/update.rs`, `src-tauri/src/android_update.rs`), and `publish.yml` draft
  releases. `package.json` is the one version source (`npm run sync:version`).

The one systems note is `docs/ARCHITECTURE.md`. `docs/app/architecture.md` points at it.

## Conventions

- Decision logic lives in `endzone-core`; the shell wires it up.
- Time inside the core is a simulated/injected clock in milliseconds (`Millis`).
- Captions use numbers from the data. `CaptionWriter` is an optional future phrasing hook.
- Component colours come from CSS custom properties in `src/theme/`.
- Accessibility is a feature: keyboard map, `aria-*`, reduced motion, AA contrast.

## Commands

Filled from `docs/app/run-test-lint.md` (the durable copy):

| Action | Command |
| --- | --- |
| Install | `npm install` |
| Test | `cargo test --workspace`; `npx vitest run` |
| Build / typecheck | `cargo build -p endzone`; `npm run lint`; `npx tsc --noEmit`; `npm run build` |
| Dev / run | `npm run tauri dev` |

A quick shell build check is `cargo build -p endzone`. Also `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `npm run sync:version`, `npm run check:env`, `npm run check:deps`.

## Workflow

1. Align on intent.
2. Consult docs on-demand only. Skip for familiar or targeted tasks. Unfamiliar subsystems: one note, `docs/ARCHITECTURE.md`.
3. Implement in small steps.
4. Update docs only if contracts or behavior changed.
5. Verify runtime or tests when the change needs it (`docs/app/verify.md`). Independent verify commands may run together.
6. Clean up processes you started.
7. If the change is large, run pre-review QA (`docs/processes/pre-review-qa.md`), then report done. Skip the table on a small edit.
8. Finish concisely.

## Concurrency

Default is parallel. Follow `docs/rules/parallel-operations.md`. Independent commands may run together (example: `cargo test --workspace` with `npx vitest run`). Stay serial when a later step needs an earlier result, when state is shared and mutable, or when two edits would hit the same file.

## Skills

| Skill | Path |
|---|---|
| agent-knowledge-base | `skills/agent-knowledge-base/SKILL.md` |
| concurrent-subagents | `skills/concurrent-subagents/SKILL.md` |
| docs-and-mermaid | `skills/docs-and-mermaid/SKILL.md` |
| compounding-knowledge | `skills/compounding-knowledge/SKILL.md` |
| living-adr | `skills/living-adr/SKILL.md` |
| agent-playwright | `skills/agent-playwright/SKILL.md` |
| api-probe | `skills/api-probe/SKILL.md` |

## Vault

`docs/`. Map: `docs/index.md`. Systems: `docs/ARCHITECTURE.md` (one file; `docs/app/architecture.md` points at it). Install into another repo: `docs/prompts/integrate-into-repo.md`.

EndZone notes with no canonical counterpart: `docs/android.md`, `docs/RELEASING.md`, `docs/CONTROLLER.md`, `docs/ESPN_DATA.md`, `docs/NEWS_FEEDS.md`, `docs/STEAM_DECK.md`, `docs/EVAL.md`, `docs/OPEN_QUESTIONS.md`, `docs/SECURITY.md`, `docs/adr/`, `docs/screenshots/`. Pitfalls: `docs/lessons-learned.md`.
