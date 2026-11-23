# PR notes: manual checks before merging

CI covers Linux: fmt, clippy, Rust tests, lint, types, Vitest and the Vite build. The checks
below need a real desktop and your own sources and keys, so they can't run in CI. Use fictional
or your own authorised content only.

## Build

- [ ] **Linux:** `npm ci && npm run tauri dev` opens EndZone in demo mode. The DEMO badge shows,
      tiles animate, and the Director rail's feature scores and the featured tile change within a
      minute or two.
- [ ] **Windows 11** (WebView2): `npm run tauri dev`. Same checks. Window minimum size is
      1180×720.
- [ ] **macOS** (WKWebView): `npm run tauri dev`. Same checks.
- [ ] `npm run tauri build -- --debug --no-bundle` succeeds on each OS. On Linux the Tauri CLI
      can idle for a long time after cargo finishes in sandboxed machines;
      `cargo build -p endzone` is the quick check.

## First run and rails

- [ ] Sources (S) shows "EndZone ships with no sources…" and "Only add sources you're authorized
      to use." The list is empty.
- [ ] "Import add-ons from an account" is visible but disabled and off.
- [ ] Settings → Score data source → ESPN refuses to turn on until the personal-use notice is
      ticked, and says "personal use only".
- [ ] The settings file is created only after a change. It lives in the OS app-config dir:
  - Linux: `~/.config/app.endzone.desktop/settings.json`
  - Windows: `%APPDATA%\app.endzone.desktop\`
  - macOS: `~/Library/Application Support/app.endzone.desktop/`

  On Unix the file is `-rw-------`.

## Playback (hls.js in the webview)

- [ ] Add an HLS stream URL you're authorised to use. It lands on tile 1, the app switches from
      demo to live, and the stream plays muted in the grid.
- [ ] With several streams, audio follows the featured tile, and A toggles audio-follow.
- [ ] Small tiles cap at 720p. Check the network panel in dev tools, or watch CPU use.
- [ ] Remove the source. The app returns to demo mode.

## mpv (tuners and MPEG-TS)

- [ ] Add a local tuner (Sources → Local tuner → your tuner's IP) or import your own M3U. The
      channels list, and copy-protected channels are disabled.
- [ ] The added tuner tile shows the "Needs mpv" note. Spawning mpv is not wired in this build,
      so check that the note is clear and that nothing crashes. If you test a build with mpv
      wired, check that one mpv window opens per tile and that mute follows the director.

## Provider windows

- [ ] Add an add-on manifest URL you're authorised to use that offers an `externalUrl` stream.
      The tile shows the provider-window note with an "Open window" button
      and no video.
- [ ] "Open window" opens a separate window titled "Provider window · Tile N" with the service's
      own page. Clicking it again focuses the same window.
- [ ] In that window's dev tools, IPC calls to EndZone's commands are rejected (the capability
      covers the `main` window only).
- [ ] Peer-to-peer and usenet results in the manifest's stream list appear under "ignored".

## CFBD key and live data

- [ ] Settings → Data → paste your own CFBD key → Save key. The field clears and the hint shows
      `set (…last4)`. The key never appears in the UI, toasts or terminal output.
- [ ] Set Score data source to CFBD. Within about 15 s the ticker fills with the day's games.
      With no streams, 4 data-only tiles are mapped to live games.
- [ ] On a Saturday with live games, captions show red-zone, close-and-late and swing reasons,
      and the director never features a tile marked "In break".
- [ ] Spot-check the parsed fields (period, clock, possession, yard line) against the
      provider's own scoreboard. The field mapping hasn't been checked against a live response
      yet.
- [ ] A wrong key produces a single "check your API key" toast per minute, with no key text.

## News and clips

- [ ] Add your own RSS feed. Headlines appear within a minute, in live mode only, and open in
      the system browser. No article bodies are shown.
- [ ] Add a video-platform key and a playlist or channel id. Clips appear and play in the
      embedded player at 640×360, one at a time. "Open" links out.

## Accessibility

- [ ] Keyboard only: 1–8, Enter/Space, Esc, B, N, D, A and S all work. Dialogs trap focus and
      return it when closed.
- [ ] With the OS "reduce motion" setting on, tiles don't animate between slots.
- [ ] A screen reader announces tile labels, for example "Tile 1: … live, featured, audio on".
