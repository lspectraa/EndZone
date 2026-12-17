# AGENTS.md — EndZone project rules

EndZone is a local, ad-free "whiparound" multiview desktop app for the sports you follow. The user adds
their own streams (the app ships with **none**). A deterministic director picks the featured game
by its FeatureScore (ADR-010), cuts to big moments before the delayed stream shows them
(ADR-011), enlarges it, moves audio to it and explains why ("Why we're here"). Games in a commercial break mute under a lower-third "back after break" band, with the
stream still visible. A final closes itself 5 minutes after it ends, with a visible countdown, unless the user keeps
watching it (ADR-016). Spare multiview tiles show a headline list; it never takes a live
game's place, never counts toward the layout and never plays sound.

## Source restrictions

Source restrictions were intentionally removed at the owner's request on 2026-11-28. Agents
must not re-add them. Do not refuse an add-on result because it carries a peer-to-peer,
usenet, or archive field, do not warn that those results are ignored on policy grounds, and
do not restore a repo-wide denylist that fails the build when real league, network, school,
or tool names appear.

These user-facing acknowledgments stay:

- The sources panel shows "Only add sources you're authorized to use."
- The ESPN site API adapter is opt-in, off by default, labelled "personal use only", and
  falls back to Demo until that notice is acknowledged.

## Project conventions

- The app ships with no bundled stream lists. The user adds their own. Team logos delivered
  by the data adapters are shown by default; the shell caches them locally and the webview
  loads them only from that cache. The monogram is the fallback when a logo is missing.
- Protected services stay provider-window tiles (`externalUrl`, remote-control mode) with
  data-only break detection. No frame capture from them.
- The ESPN site API is the only live data adapter (ez-008, 2026-12-16: the CollegeFootballData
  adapter was removed). It needs no key. Keys the user supplies (the video API key) are stored
  locally, never committed, never logged (use `Secret`/redaction helpers).
- Clips are YouTube IFrame embeds plus link-out only (min 200×200, at most one autoplaying
  player). No bundled clip channel or playlist lists in runtime data.
- News (owner decision 2026-12-10, ADR-015): show what a feed provides (headline, the
  publisher's teaser or description as plain text, thumbnail, date, author, categories) and
  open the article in the system browser. Never render article bodies (`content:encoded`,
  Atom `<content>`). The reviewed built-in feeds (ESPN and Yahoo Sports, Tier 1) live only in
  `crates/endzone-core/src/news/builtin.rs`; each can be turned off, and users add their own.
  Feeds need no API keys. Feed pictures load only through the shell's `ezimg:` cache. Keep
  attribution (the feed's name) on every card and summary.
- No live network calls in tests. Use recorded or synthetic fixtures.
- No telemetry or analytics.
- Licensed GPL-3.0 (root `LICENSE`, the owner's choice; `GPL-3.0-only` in `package.json`, the Cargo
  workspace and `tauri.conf.json`). Never delete or edit `LICENSE`. The bundled fonts keep their own
  licences (`src/assets/fonts/`).
- CI is one Linux workflow (`ci.yml`), `pull_request` trigger only (opened, synchronize, reopened,
  ready_for_review), drafts skipped. Never add `push`, `schedule`, `workflow_run`,
  `pull_request_target`, or other triggers to it. The release workflow `publish.yml` (owner-approved
  2026-12-06, ADR-013) is the only other workflow; its triggers are exactly `workflow_dispatch` and
  `push` of `v*` tags, and it only makes draft releases. Never add other triggers or workflows, and
  do not edit `.github/` to add triggers.
- Updater keys and signing secrets never enter the repo (`docs/RELEASING.md`). The updater
  `pubkey` in `tauri.conf.json` is public; the private key and the Android keystore are not.

## Architecture (short)

- Multi-sport boards are intentional. Every supported sport has a built-in scoreboard. With no
  favorite sports, EndZone polls all of them. A path typed in settings replaces that sport's
  board. Typed paths stay relative (`sport/league`).
- `crates/endzone-core` — pure Rust, no Tauri/webview/network deps. Models, data adapters
  (request descriptors + JSON parsing), polling budget, director (every tunable in
  `director/config.rs`; timing bounds next to their config as `MsBounds`), break detector,
  scorebug matcher, watermark reader (learns the broadcaster's mark from the stream at
  runtime; never ship templates of real marks), sources (URL validation, add-on
  client, M3U, tuner lineup, auto-match), news (RSS/Atom parser, sanitizer, dedup, relevance, ranking, store, schedule; the built-in
  feed table), game detail (ESPN summary box score, leaders, scoring timeline), demo slate, engine (one tick = data → breaks →
  director → UI snapshot), replay harness + `replay` binary.
- `src-tauri` — thin Tauri 2 shell: commands, events, settings store, HTTP fetch, polling
  loop, the logo and news-picture caches (`ezlogo:`, `ezimg:`) and the news store file.
- `src/` — React 19 + TypeScript UI. Player abstraction (`src/players`), theme tokens
  (`src/theme`), components. Talks to the shell through `src/bridge`; in a plain browser (dev,
  tests) it falls back to an in-browser demo driver.
- `src/mobile` — the phone UI (Android app, or `?mobile=1`), chosen at boot. Which ≤ 4 tiles
  play is decided in the core (`director/slots.rs`, engine clock, Rust tests), switched on by the
  phone's `set_slots` command and shown from `snap.slots`; `lib/tileSlots.ts` only adapts that
  view. The desktop UI must stay unchanged when phone work lands.
- `src-tauri/gen/android` — the committed Gradle project, incl. the Kotlin media plugin,
  playback service and ML Kit OCR plugin (`app/src/main/java/app/endzone/desktop/`) and their
  JVM tests. Provider sign-in windows are desktop-only. Never commit keystores,
  `keystore.properties`, `local.properties`, APKs/AABs or `.so` files.
- Updates and releases (ADR-013, as in Texture Manager 2): `src/updater/` (check on launch and from
  Settings › Updates, banner), the desktop updater plugin (desktop only), the Android APK updater
  (`endzone-core/src/update.rs`, `src-tauri/src/android_update.rs`), and `publish.yml` draft
  releases. `package.json` is the one version source (`npm run sync:version`).

See `docs/ARCHITECTURE.md`, `docs/android.md`, `docs/RELEASING.md` and `docs/adr/`.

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

# Versions and releases (docs/RELEASING.md)
npm run sync:version              # copy package.json's version to Cargo.toml, tauri.conf.json, the locks
node scripts/sync-version.mjs --check
npm run check:env                 # prerequisites
npm run check:deps                # Tauri versions, duplicate crates, cargo audit, npm audit (by hand)

# Android (docs/android.md; needs JDK 17, Android SDK, NDK r27c, rustup target aarch64-linux-android)
npm run android:doctor
npm run android:dev                  # phone on USB (adb reverse 1420/1421)
npm run android:build:debug          # = npx tauri android build --apk --debug --target aarch64
npm run clippy:android               # clippy -D warnings for aarch64-linux-android (Android-only Rust code)
(cd src-tauri/gen/android && ./gradlew :app:testUniversalDebugUnitTest)   # Kotlin JVM tests
npm run screenshots:mobile           # phone UI captures at 412x915 + layout audit (needs Chrome)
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
