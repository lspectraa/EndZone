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
      to use." The list is empty. There is no "Import add-ons from an account" control.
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
## Live data (ESPN only)

- [ ] Settings → Data has Demo and ESPN site API only. Turn on the personal-use switch, then pick
      ESPN site API. Within about 15 s the ticker fills with the day's games. With no streams,
      4 data-only tiles are mapped to live games.
- [ ] With no favorite sports, every supported board is polled (NCAA Football, NFL, NCAA Men's
      Basketball, NBA, NHL, MLB, Premier League).
- [ ] Favorite one sport (say NHL). Only that board is polled, and the other leagues no longer
      appear. Unplug the network: the status line says Offline for that board too.
- [ ] On a day with live games, captions show the sport's reasons (red zone, close and late,
      swings), and the director never features a tile marked "In break".
- [ ] A settings file from before ez-008 with `"dataAdapter": "cfbd"` and a `cfbdKey` opens in
      the demo. After any save, `cfbdKey` is gone from `settings.json`.
- [ ] The video API key (Settings › News & clips) saves, the field clears, and the hint shows
      `set (…last4)`. The key never appears in the UI, toasts or terminal output.

## News and clips

- [ ] Built-in feeds show headlines on first run.
- [ ] Add a feed: the preview appears, then Add.
- [ ] Paste a web page. The reasons say it is not a feed.
- [ ] Turn a built-in feed off. Its stories leave.
- [ ] Open a summary, then Open article. The system browser opens. No article body is shown.
- [ ] Spare multiview tiles show a headline list.
- [ ] A final counts down. Keep watching stops it. Close now closes it.
- [ ] When nothing is on, Multiview says "No games on right now" and Go to Home returns to Live.
- [ ] J opens News.
- [ ] With live scores on and no video API key, clips from the built-in channels appear on Live
      within a minute and play in the embedded player, one at a time. "Open in browser" links out.
- [ ] Settings › News & clips: add a channel by `@name` and a playlist by link, rename one, turn
      one off, remove one. Live follows each change. The same on the phone.
- [ ] Add a video API key: clips still load. Enter a wrong key: a message says so, and the public
      feeds are used.

## Accessibility

- [ ] Keyboard only: 1–8, Enter/Space, Esc, B, N, D, A and S all work. Dialogs trap focus and
      return it when closed.
- [ ] With the OS "reduce motion" setting on, tiles don't animate between slots.
- [ ] A screen reader announces tile labels, for example "Tile 1: … live, featured, audio on".

## Updates and releases (ADR-013, docs/RELEASING.md)

- [ ] Browser, no keys: `npm run dev`, open `http://localhost:1420/?simulateUpdate=1`. About 1.5 s later the
      "Update available" banner shows `v0.1.0 → v0.1.1`; "Install and restart" shows the download percentage and
      applies nothing; "Later" hides it. Settings › Updates (section 09 of 09) shows the simulate note. Without the
      parameter, Settings has 8 sections and no banner appears.
- [ ] Phone UI in a browser: `?mobile=1&simulateUpdate=1` shows the banner at the top and Settings lists
      Updates as row 10.
- [ ] After the keys exist: a manual publish run (Actions → publish → Run workflow) makes a draft release with the
      MSI, both DMGs, the `.app.tar.gz` + `.sig` files, `latest.json`, the APK and `android-latest.json`. Both macOS
      jobs pass "Verify macOS code signature". Delete the draft.
- [ ] Real update: install vX from a published release, publish vX+1, start vX: the banner offers vX+1 and
      "Install and restart" relaunches into it with sources and settings kept.
- [ ] macOS first open: right-click → Open works; `xattr -cr "/Applications/EndZone.app"` fixes "damaged".
- [ ] Android: "Download and install" asks for "Install unknown apps" once, then the system installer opens
      (docs/android.md device checklist 24–25).
- [ ] Offline: no message at launch; Settings › Updates › Check for updates says "Could not check for updates. …".
