# ADR-001: Tauri 2 + React 19 + TypeScript + Vite

**Status:** Accepted · 2026-11-14

## Context
EndZone is a desktop app that renders 4–8 video tiles, polls score data and runs a director loop.
The owner's stack is Tauri + React + TypeScript. A comparable open-source IPTV player proves
Tauri 2 multiview works in practice.

## Decision
- Shell: **Tauri 2** (Rust). Small binaries, native webview, Rust for polling and decision logic.
- UI: **React 19 + TypeScript (strict) + Vite**. ESLint (flat config) + Prettier.
- Tests: **Vitest + Testing Library** (jsdom) for the UI; `cargo test` for Rust.
- Rust: stable toolchain, `rustfmt` + `clippy -D warnings`.

## Consequences
- The webview differs per OS (WebView2/Chromium on Windows, WebKit on macOS and Linux). Media
  support (MSE for hls.js, codecs) must be verified per OS; Linux WebKitGTK is the weakest.
- No Node runtime ships with the app; all privileged work goes through Tauri commands.
