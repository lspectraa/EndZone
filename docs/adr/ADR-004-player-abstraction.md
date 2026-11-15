# ADR-004: Player abstraction — hls.js first, mpv subprocess backend, provider windows, no DRM

**Status:** Accepted · 2026-11-14

## Context
Tiles can be an HLS/HTTP URL, an MPEG-TS URL from a local tuner, a video embed, or a
DRM-protected service. hls.js (MSE) works in WebView2 and recent WebKit. Embedding libmpv in a
Tauri window (tauri-plugin-libmpv) requires a transparent window and is self-described as
experimental on Linux and untested on macOS.

## Decision
A single TypeScript `Player` interface (`src/players/types.ts`): `attach(el)`, `load(source)`,
`setMuted`, `setVolume`, `setQuality('featured'|'small')`, `destroy`, plus capability flags
(`canReadFrames` for scorebug detection, `isExternalWindow`). Backends:
1. **HlsPlayer** (hls.js in the webview, native HLS fallback on WebKit). Small tiles request a
   capped level (≈720p) — the featured tile is uncapped.
2. **DemoPlayer**: canvas-drawn field graphics for demo mode (no footage).
3. **EmbedPlayer**: YouTube IFrame for `ytId` sources and clips (min 200×200, no autoplay unless it
   is the only autoplaying player).
4. **ProviderWindowPlayer**: opens the provider's own page in a separate window
   (remote-control mode). The app can open, focus and close it; it cannot read frames or audio,
   so break detection is data-only. Never attempt to play or bypass DRM.
5. **MpvPlayer** (stub): mpv as a *subprocess* with its own window, controlled over its JSON IPC
   socket (mute/volume/quit). The command and IPC messages are built in the core
   (`sources::mpv`) and unit-tested; the shell-side spawn is behind a setting and needs
   Windows/macOS testing. Embedded libmpv rendering is deferred (risk on Linux).

## Consequences
- MPEG-TS tuner streams need mpv (or a relay that serves HLS) because the webview can't play TS.
- Provider windows and mpv windows are external; the director's "move" for those is focus/mute,
  not resize.
