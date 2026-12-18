# Run, test, lint

Record the real commands for this repo after the first index. Do not invent scripts.

CI (`.github/workflows/ci.yml`) uses Node 24. The workspace Rust MSRV is 1.90 (`Cargo.toml` `rust-version`).

## Day-to-day

| Command | Purpose |
| --- | --- |
| `npm install` | Dependencies |
| `npm run tauri dev` | Desktop app |
| `cargo build -p endzone` | Quick Tauri shell build |
| `npm run build` | `tsc --noEmit` and the Vite production build |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | Typecheck |
| `npx vitest run` / `npm test` | Frontend tests |
| `cargo test --workspace` | Rust tests |
| `cargo fmt --all -- --check` | Rust format check |
| `cargo clippy --workspace --all-targets -- -D warnings` | Rust lints |
| `npm run sync:version` | Copy `package.json`'s version into Cargo.toml, tauri.conf.json, and the locks |
| `node scripts/sync-version.mjs --check` | Check that version sync |
| `npm run check:env` | Prerequisite check |
| `npm run check:deps` | Tauri versions, duplicate crates, cargo audit, npm audit |
| `cargo run -p endzone-core --bin replay -- --help` | Replay harness |
| `scripts/smoke-xvfb.sh` | Headless shell smoke test after a custom-protocol build |
| `npm run screenshots` | Desktop captures at 1440×900 and 1280×800, plus the layout audit |
| `npm run screenshots:mobile` | Phone UI captures at 412×915, plus the layout audit |
| `npm run android:doctor` | Android toolchain check |
| `npm run android:dev` | Phone on USB (`adb reverse` 1420/1421) |
| `npm run android:build:debug` | Debug APK (`npx tauri android build --apk --debug --target aarch64`) |
| `npm run clippy:android` | Clippy for `aarch64-linux-android` |

Kotlin JVM tests: `(cd src-tauri/gen/android && ./gradlew :app:testUniversalDebugUnitTest)`.

`npm run dev` is Vite only. `npm run format:check` is Prettier. `npm run tauri build -- --debug --no-bundle` builds the shell through the Tauri CLI.

## Concurrent execution

Independent commands may run in the same turn as each other and as reads, searches, edits, or sub-agents, as long as they do not write the same file or share a mutating cwd. Full rule: [[parallel-operations]].

Stay serial when the next command needs the previous result (install before test, build before run).
