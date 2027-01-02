# Security and IPC surface

This covers what the desktop shell exposes to the webview, how untrusted input is handled, and
how API keys are kept out of logs. It records the hardening pass 1 audit (2026-11-15): each
finding, its fix, and the test that keeps it fixed. EndZone has no server, no accounts and no
telemetry of its own. On Android, Google's ML Kit sends metrics to Google (see
[Google ML Kit on Android](#google-ml-kit-on-android)). The threat model is a local desktop app that
fetches URLs the user typed, plus responses from add-ons, tuners and playlists, which are untrusted input.

## Trust boundaries

| Boundary | Trusted? | Where it's enforced |
|---|---|---|
| Webview → shell (IPC commands) | **No.** Treat it as possibly compromised (an XSS in the UI, a hostile embed) | `src-tauri/src/lib.rs` commands; `capabilities/{default,desktop,mobile,titlebar-windows,titlebar-macos}.json`; `build.rs` ACL |
| Add-on manifests, catalogs, stream lists | No | `endzone-core/src/sources/addon.rs` |
| Tuner `discover.json` / `lineup.json`, M3U playlists | No | `endzone-core/src/sources/lineup.rs` |
| URLs the user types | Validated, not trusted | `endzone-core/src/sources/url.rs` |
| HTTP redirects | No | `src-tauri/src/net.rs` + `url::redirect_allowed` |
| `settings.json` on disk | Re-checked on load | `src-tauri/src/settings.rs`, `Session::sanitize` |
| Provider windows (service pages) | No. They get no IPC at all | Capability scoped to `main`; navigation limited to http(s) |
| App updates (`latest.json`, installers, `android-latest.json`, APKs) | No | Desktop: the updater plugin verifies each download against `plugins.updater.pubkey` (minisign). Android: `endzone-core/src/update.rs` + `src-tauri/src/android_update.rs`. The manifest is **not signed**; it and the APK are fetched over https with the bundled public roots only (no user-added CA), the APK URL must be this repository's release asset for the manifest's own version, and its SHA-256 must match. The URL and hash stay in the shell (the webview can't pass them). Before the installer opens, the Kotlin plugin checks the APK's package name, signing certificate and version against the installed app |

## IPC surface

The shell exposes **50 commands** (the `COMMANDS` list in `src-tauri/build.rs`). Pass 1 had 17;
pass 2 added `retry_data`, which takes no arguments and only clears the data-feed backoff; the
mirror, game and linear-channel commands came with the source work; the Android app added
`mobile_media`; the auto updater (2026-12-06, ADR-013) added the five Android update commands.
Settings › Sources v2 (ADR-014) replaced `add_stream_url`, `read_channel_streams`, `read_tuner`,
`import_m3u` and `add_channel` with twelve source-entry commands. The Dec 6 audit (E7) added
`save_state_now`, which the desktop updater calls before an install or relaunch exits the app.
Keyless clips (ez-028) added `get_clip_sources` and `check_clip_source`.
Steam Deck / controller support (ez-002, 2026-12-13) added the desktop-only `get_display_mode`.
Native controller reading (2026-12-14) added no command: a desktop-only shell thread reads
controllers with gilrs (Windows.Gaming.Input on Windows, evdev under `/dev/input` on Linux, IOKit
on macOS) and emits one event, `pads`, to the `main` window only: each connected pad's name and
USB ids, and its buttons and axes in the standard layout (`endzone-core/src/gamepad.rs`). Nothing
is logged or stored, and nothing leaves the machine. The UI ignores it while the window isn't
focused.
App fullscreen added `window_mode` (desktop only): read the frame, enter or leave OS
fullscreen, and restore the previous frame. The multiview's game fullscreen uses that same
command when it enters, and when it leaves a window this session fullscreened. A window that
started fullscreen is left alone. It is not a general window API.
Keeping the screen on (ez-055) added `keep_awake` (desktop only): one yes or no. The shell asks the
OS not to dim, blank or sleep the display, or takes that back (`src-tauri/src/keep_awake.rs`).
Nothing about what is playing is passed on: other apps that list such requests see "EndZone" and
"Games are playing".
The UI calls every one of them (a test checks this against `src/bridge/tauri.ts`
and `src/bridge/mobileNative.ts`, and another checks that this page names each one):

- **Engine:** `get_snapshot`, `engine_command`. Engine commands are a validated tagged enum
  (`Command` in `endzone-core/src/engine.rs`). Besides the director controls it carries the
  phone's tile commands, `set_slots`, `keep_slot`, `pin_slot`, `swap_slot`, `trade_slots`,
  `add_slot` and `remove_slot`; they only touch the core's slot layer, which bounds them (at most 4 screens,
  pins that fit) and refuses anything else with a fixed message (`SlotRefusal`). A swap or a remove of the
  program or the heard tile also hands that role to another tile, as `feature` does. In live mode a remove also closes
  that tile and takes its game's own saved stream out of Sources (ADR-019); `remove_source` does the same by stream id.
  `open_bracket` with no sport makes the core read the structure of the playoff games it already has (ADR-020). With one
  of the known sports it reads that league's standings and playoff games, from fixed addresses on the same two hosts
  (ADR-021).
- **Settings:** `get_settings`, `save_settings`, `set_secret`
- **Data feed:** `retry_data`
- **Sources:** `list_sources`, `source_count`, `read_manifest`, `add_addon_stream`, `remove_source`,
  `assign_source`, `try_mirror`, `find_another_stream`
- **Settings › Sources:** `detect_source`, `save_source`, `edit_source`, `remove_source_entry`,
  `undo_remove_source`, `list_channels`, `check_source`, `refresh_source`, `find_streams`,
  `test_stream`, `pin_stream`, `addon_details`
- **Games and channels:** `watch_game`, `list_linear_channels`, `watch_channel`
- **Favorites:** `team_catalog` (league teams, including ones with no game on this date; logos are local cache URLs only)
- **Outside the app:** `open_external`, `open_provider_window` (desktop only)
- **Desktop updates:** `save_state_now` (desktop only; no arguments, saves the learned state)
- **Display (Steam Deck Game Mode):** `get_display_mode` (desktop only)
- **App fullscreen:** `window_mode` (desktop only; frame, fullscreen, restore)
- **Screen stays on:** `keep_awake` (desktop only; on or off)
- **Phone:** `mobile_media` (Android only)
- **Android updates:** `android_check_app_update`, `android_download_app_update`,
  `android_install_app_update`, `android_can_install_packages`,
  `android_open_install_permission_settings` (Android only)

How the surface is controlled:

- **ACL.** `build.rs` declares the commands through `tauri_build::AppManifest`, so Tauri's ACL
  covers them. A command runs only if a capability grants `allow-<command>`.
- **The capabilities** apply to the `main` window only. `default.json` (every platform) grants
  the shared commands plus `core:event:allow-listen` and `core:event:allow-unlisten`;
  `desktop.json` adds `open_provider_window`, `save_state_now`, `get_display_mode`,
  `window_mode` (app fullscreen only, not the general window API), `keep_awake` and the desktop
  updater's `updater:default` and `process:default` (check, download and install an update, then
  relaunch; 2026-12-06,
  ADR-013) on Linux, macOS and Windows; `mobile.json` adds `mobile_media` (2026-12-04, ADR-012)
  and the five Android update commands on Android only. `titlebar-windows.json` grants the
  custom title bar's minimize, toggle-maximize, close, drag, double-click maximize, and the
  maximized and focused queries, on Windows only. `titlebar-macos.json` grants drag and that
  double-click zoom, on macOS only, so the overlay title bar can move the window. Linux keeps
  the native frame and is not granted these. None grants `core:default` (window, app,
  path, menu or tray APIs), any other plugin permission or `remote` origins. The Android media,
  OCR and APK-update plugins (Kotlin) are reached from Rust only; their plugin commands are not
  granted.
- **Android network.** These are the owner's decisions (ADR-012), kept on purpose so the user's
  own streams, tuners and add-ons work as on the desktop:
  - Cleartext HTTP is allowed in every build type: `usesCleartextTraffic="true"` and a network
    security config (`res/xml/network_security_config.xml`) for all domains that permits
    cleartext and trusts the system and user-added CAs.
  - The WebView allows mixed content (`MIXED_CONTENT_ALWAYS_ALLOW` in `MainActivity.kt`). The
    app page is `http://tauri.localhost` today, so nothing is mixed; the setting keeps http
    streams and tuners playing if the origin ever moves to https.
  - The shell's own HTTP (data feeds, add-ons, tuners, playlists, logos) uses rustls with the
    bundled webpki roots **plus** every certificate in the phone's `AndroidCAStore` (system and
    user-added CAs), read once over JNI, parsed and validated by rustls and de-duplicated
    (`src-tauri/src/net.rs`, `android_ca.rs`). A home-lab CA the user installed works for Rust
    fetches the same way it does for the WebView. If the read fails, the bundled roots still
    work. The desktop keeps the bundled roots only. The **Android update client** is the exception:
    it trusts the bundled public roots only, never a CA the user added (Dec 6 audit, E1).
  - The CSP is the same as on the desktop.
- **Android backups.** `allowBackup="false"`, and `res/xml/backup_rules.xml` (Android ≤ 11)
  and `data_extraction_rules.xml` (12+, cloud backup and device-to-device transfer) exclude
  every domain, so `settings.json` with the API keys never leaves the phone that way.
- **One narrow FileProvider (updates only).** The Android app shares exactly one directory:
  `cache/updates/`, where a verified update APK waits for the system installer
  (`res/xml/apk_update_paths.xml`, a single `cache-path`). The provider is not exported and
  grants a read permission per intent only. `REQUEST_INSTALL_PACKAGES` lets EndZone open the
  installer once the Kotlin plugin has checked that the APK's package name and signing
  certificates equal the installed app's and its version is higher; Android still asks the user,
  and installs over EndZone only when the APK is signed with the same key. Both came with the updater (2026-12-06, ADR-013), replacing the Dec 4 audit's
  "no FileProvider" (E11); a test pins the exact shape.
- **The opener plugin** runs from Rust only (`open_external`, http(s) URLs only). The webview
  has no `opener:*` permission.
- **Verified in the real shell.** The headless smoke run prints `ui_ipc_calls=N`, the number
  of webview `get_snapshot` calls that went through. With the capability as shipped it was 1.
  With `allow-get-snapshot` removed it was 0, so the ACL denies ungranted commands.

Input checks on the commands:

| Command | Checks |
|---|---|
| all string args | ids, names, hints and the game id are capped at 256 bytes before any work is done |
| `read_manifest`, `add_addon_stream` | manifest URL rules. The channel id is percent-encoded into the path. An added stream comes from the shell's own cached triage, or a fresh fetch, never from the UI. Adding only saves |
| `detect_source` | 2 MiB cap on pasted or dropped text. Detection is the core's pure `detect_paste` / `detect_file` / `detect_as`. Addresses are read through the normal client (12 s timeout, redirect rules, 8 MB cap); a stream address is only probed (first 64 KiB). The playlist or tuner lineup the shell read is held for saving |
| `save_source` | a playlist or tuner is saved only from the channels the shell itself read for the preview (matched by address), so the UI can't invent a URL, clear a channel's DRM flag or add headers. Pasted text is parsed again in the shell. Stream links pass the strict URL rules; headers go through `clean_headers` (Referer / User-Agent allowed, connection and credential headers refused). Adding only saves |
| `edit_source`, `remove_source_entry`, `undo_remove_source`, `list_channels`, `pin_stream` | a tagged enum for edits; ids must exist; names are cleaned and capped; a new stream or add-on address passes the same URL rules. Undo works only within ten seconds (in memory) |
| `check_source`, `refresh_source`, `test_stream`, `addon_details` | manual only. One bounded request per source through the normal client; a Test reads at most 64 KiB and never plays anything |
| `save_settings` | known keys only; ranges clamped; feed URLs validated; built-in feed URLs come from the table, never from the patch; ESPN needs the acknowledgement |
| `set_secret` | ≤ 256 characters, no control characters. It never returns the value; the UI only gets "set (…last 4)" |
| `get_news` | query fields clamped (`limit ≤ 60`); returns plain text and local image URLs only |
| `team_catalog` | no arguments; returns league teams already learned, with logos rewritten to the local cache |
| `get_feeds` | no arguments |
| `check_feed` | URL through `parse_http_url`; bounded probe (2 MiB, same redirect rules); nothing saved |
| `get_clip_sources` | no arguments; ids, titles, counts and the reason a read failed. No key |
| `check_clip_source` | the text is only read for a YouTube channel or playlist id (`clips/address.rs`); any other host is refused before a request. The shell then builds the address itself, always `https://www.youtube.com/`: the channel's page for an `@name`, and the public feed. Normal client limits, never with the video key; nothing saved |
| `refresh_news` | optional feed id must exist |
| `open_news` | an id only; opens the **stored** http(s) URL; the webview never passes a URL |
| `game_detail` | the game id must be on the board; ESPN acknowledgement and adapter checked; renews a 150 s lease |
| `open_external` | http(s) only, strict URL rules |
| `open_provider_window` | strict URL rules, tile < 8. The window navigates only to http(s) and has no IPC. Not built on Android (the mobile stub is never granted) |
| `get_display_mode` | desktop only; no arguments. Returns whether SteamOS Game Mode was detected (from `XDG_CURRENT_DESKTOP`, `SteamOS` and `SteamGamepadUI` only, read once at startup; no other variable is read and none is logged), which of those matched, whether `--fullscreen` was passed and whether the main window is fullscreen |
| `window_mode` | desktop only. Reads the main window's frame, enters or leaves its OS fullscreen, or restores a saved frame (maximized, or a positive width and height). Game fullscreen does not call enter or leave. No other window and no general window API. The mobile stub refuses and is never granted |
| `keep_awake` | desktop only; one boolean. Holds or releases one display request with the OS: `SetThreadExecutionState` on Windows, an IOKit power assertion on macOS, `org.freedesktop.ScreenSaver` or the desktop portal on Linux. The reason is a fixed text. The request ends with the app, also after a crash. The mobile stub refuses and is never granted (the phone sets a window flag through `mobile_media`) |
| `assign_source`, `try_mirror` | tile index and, for `assign_source`, the id of a saved source. Both can take the game id and source id the page saw on the tile. These are only compared, and a tile that shows something else is left alone |
| `find_another_stream` | tile index, and the same two ids to compare. They are compared again before the replacement goes on the tile. The replacement comes from the shell's catalog search, never a URL from the UI. Refuses demo mode, a tile with no stream, a linear channel, and a game before its scheduled start |
| `engine_command` | a tagged enum; unknown types fail to deserialize. Slot commands are bounded by the core's slot layer |
| `android_check_app_update` | Android only; no arguments. GETs `android-latest.json` from the published GitHub release with the bundled public roots only (redirects re-checked: https, this repository's `github.com/…/releases/` path or GitHub's release-asset hosts only); the core parses it and offers only a newer version whose APK URL is exactly this repository's release asset for that version and whose SHA-256 is 64 hex characters (`endzone-core/src/update.rs`). The URL and hash are kept in the shell; the webview gets the version and notes only |
| `android_download_app_update` | Android only; **no arguments**. Downloads the APK the shell's own last check pinned (none → refused before any request), with the same roots and redirect rule. The APK is written to `cache/updates/update.apk.partial`, hashed while it downloads, and kept only when the SHA-256 matches |
| `android_install_app_update` | Android only. Accepts only the path of the APK a download just verified (`cache/updates/update.apk`); anything else is refused before Kotlin sees it. Kotlin then refuses an APK whose package name or signing certificates differ from the installed app's, or whose version isn't higher. The system installer still asks the user |
| `android_can_install_packages`, `android_open_install_permission_settings` | Android only; no arguments. Read the "Install unknown apps" state or open that settings page for EndZone |
| `mobile_media` | Android only. A validated tagged enum (`src-tauri/src/mobile.rs`): title and subtitle ≤ 160 characters; the volume level is an unsigned integer that the UI clamps to 0…the phone's maximum before sending, and Android clamps it again |

## Content Security Policy

Production (`app.security.csp`):

```text
default-src 'self' ipc: http://ipc.localhost; script-src 'self'; style-src 'self';
img-src 'self' data: blob: ezlogo: http://ezlogo.localhost ezimg: http://ezimg.localhost; font-src 'self';
media-src 'self' blob: data: http: https:;
connect-src 'self' ipc: http://ipc.localhost http: https:; frame-src https://www.youtube-nocookie.com;
worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

- **No inline or eval script, and no inline style.** React's `style={{…}}` goes through
  CSSOM, which CSP allows.
- **Remote images are not allowed.** Team logos from the data feeds (on by default since the
  ADR-003 amendment of 2026-11-17) are downloaded by the shell, not the webview, and served from
  the local cache through the `ezlogo:` URI scheme (`http://ezlogo.localhost` is the same scheme
  as Windows/Android webviews spell it). News pictures follow the same rules through `ezimg:`
  (1 MiB per file, 64 MiB total, https only, no SVG). So do the clips' pictures (ez-036), in the
  same cache: the core only names a video's own picture on a YouTube image host
  (`media::feed_picture`, `media::video_picture`), and the UI's `localImage` only accepts the
  cache's own URLs. Those two schemes are the only `img-src` additions. Earlier builds allowed `img-src https:` so feed logos could load straight from the
  feed's image host; that allowance is gone.
- **Logo cache** (`src-tauri/src/logos.rs`): https only on every hop (at most 3 redirects, each
  re-checked by the core URL rules: no credentials, no local hosts), no cookies, 10 s timeout,
  512 KiB per file, the body must sniff as PNG/JPEG/GIF/WebP (no SVG is ever served, whatever
  the server says), at most 3 downloads at once, 48 MiB total with oldest-first eviction,
  re-fetch after 7 days (the cached file keeps being served meanwhile) and a 30-minute back-off
  after a failure. Files live in the app cache dir under `logos/`, named by a hash of the URL;
  the scheme handler only answers 32-hex-digit keys, sends `X-Content-Type-Options: nosniff`
  and re-sniffs the file. The UI's `safeLogoSrc` only accepts those local URLs (and inline
  `data:image/…` for the browser demo's generated placeholders).
- **Only the privacy-enhanced video embed can be framed.** The tile embeds and the clip player also
  carry `sandbox="allow-scripts allow-same-origin allow-presentation"`, which blocks popups,
  top-level navigation and forms.
- **The clip player talks to its frame** (`src/lib/clipPlayer.ts`). It reads a message only when it comes
  from `https://www.youtube-nocookie.com` and from the frame it opened, and takes only the player's
  state and an error code from it. It sends only to that origin: play, pause, mute and volume.
- **The one broad allowance:** `media-src` and `connect-src` allow `http:` and `https:`.
  Streams are on hosts the user chooses, and hls.js fetches playlists and segments with
  XHR/fetch. Tuners on the LAN are plain http.
- **`devCsp`** is the same policy plus `style-src 'unsafe-inline'` and
  `ws://localhost:1420`, because the Vite dev server injects styles and uses an HMR socket.
  A test checks that it differs only in those two places. The Android override
  (`tauri.android.conf.json`) also allows `ws://*:1421`, the HMR socket on the computer's LAN
  address when `npm run android:dev -- --wifi` runs the phone over Wi-Fi. That is the dev
  policy only; release builds use the production CSP above.
- **Tests:** `src-tauri/src/security_tests.rs` checks every directive above, checks that no
  dangerous switches are set (asset protocol, `withGlobalTauri`, remote IPC, extra tauri
  features) in the desktop config **and** in the Android config merged over it (RFC 7396, as
  the Tauri CLI does), allows the Android override to change only `bundle.targets`,
  `bundle.createUpdaterArtifacts` (which must be false) and `app.security.devCsp`, allows plugin
  config for the desktop updater only (pubkey, endpoints, Windows install mode; no `dangerous*`
  switch), and checks that the command list matches across `build.rs`,
  `generate_handler!`, the capabilities, the UI bridge and this page.
  `src-tauri/src/android_config_tests.rs` checks the Android project: backups off and every
  domain excluded, exactly one FileProvider with a single `cache-path` for update APKs, the
  network security config and cleartext as documented,
  release builds that fail without a keystore unless explicitly opted in, and a pinned Gradle
  checksum.
- **Checked in the real webview:** the custom-protocol build renders the full Control Room
  under this CSP in the Xvfb smoke run.

## Untrusted input rules

**Feeds (RSS/Atom).** A DOCTYPE is refused. Depth is at most 32. A document is refused past
200 000 events, 2 MiB or 200 items. Text becomes plain text: tags stripped, entities decoded
once, controls and bidi marks removed, length caps applied. Link and image URLs go through
`parse_http_url`; images are https only. Tracking parameters are stripped. Nothing from a feed
is rendered as HTML (the ESLint `dangerouslySetInnerHTML` rule).

**URLs** (`parse_http_url`, used everywhere a URL enters):

- http/https only, at most 4096 bytes, no whitespace or control characters.
- **No credentials** (`user:pw@host`). They would be stored in plain text and shown in the
  sources list.
- Ports must be 1–65535. A bad port is an error, not silently dropped.
- Host names must be ASCII LDH labels (non-ASCII names must be punycode) or bracketed IPv6.
  An IPv4 host must be a canonical dotted quad. Forms like `2130706433`, `0x7f000001` and
  `127.1` are rejected, because the HTTP client's URL parser would turn them into loopback
  addresses that the local-address check doesn't recognise.
- **Port 11470 is refused on every host**, not only loopback and not only manifests.
  A name the core cannot resolve is refused too, so a DNS name cannot sneak past the check.
  Local addresses are still rejected on other ports: `localhost`, `*.localhost`, `*.local`,
  127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 0/8, `::1`, `fc00::/7`, `fe80::/10`,
  IPv4-mapped and IPv4-compatible IPv6 (including the hex form `::ffff:7f00:1`).

**Redirects:** every hop must pass the same URL rules. An https URL may not redirect to http.
Requests that carry an API key may only redirect to the same host and port. Without this a
cross-host redirect would forward `X-Goog-Api-Key`, because reqwest strips only its standard
credential headers. At most 5 hops.

**Headers from add-ons and playlists** (`clean_headers`):

- Names must be RFC 7230 token characters.
- Values may not contain control characters or commas, since mpv joins header fields with
  commas.
- Dropped: `Host`, `Cookie`, `Authorization`, `Origin`, `Connection`, hop-by-hop headers,
  `Proxy-*`, `Sec-*` and the API-key header name.
- At most 8 headers, each value at most 512 bytes.
- Applied when parsing streams, when parsing M3U, when adding a channel, when loading
  settings, and when building mpv arguments.

**Labels** (stream names, channel names and numbers, groups): control characters are removed,
and labels are trimmed and capped at 80 characters (16 for channel numbers). The UI renders
text through React, so there is no HTML injection path; no `dangerouslySetInnerHTML` is used.

**Add-on stream triage:** a plain `url`, `ytId`, or `externalUrl` is accepted. `infoHash`,
usenet fields (`nzbUrl`, `servers`), and archive fields (`rarUrls`, `zipUrls`) do not refuse
that result; the plain URL is what playback uses. A result with nothing the player can open
is skipped. Video ids must be 1–64 characters of `[A-Za-z0-9_-]`.

**Property and fuzz tests:** `crates/endzone-core/tests/input_fuzz.rs` uses the core's
deterministic RNG, with no new dependencies. Each run covers:

- 30k URL inputs: random strings plus valid URLs mutated with hostile fragments.
- 10k redirect pairs.
- 5k header sets.
- 3k add-on stream lists.
- 4k mangled add-on bodies.
- 2k M3U playlists and tuner lineups.
- 3k settings patches.
- 500 secrets.

They check invariants, not just "no panic":

- Accepted URLs keep every rule above, and parsing is idempotent.
- Allowed redirects keep keyed requests on their host.
- Add-on results that also carry peer-to-peer, usenet, or archive fields are still accepted when they have a playable URL.
- Every channel URL validates and every header set is clean.
- Settings stay in range.
- A secret never shows up in `Debug`, `Display` or its hint.
- URL error text never echoes the input.

## API keys and logs

- **Storage.** Keys (the video API key; the ESPN data feed needs none) live only in
  `settings.json` in the OS app-config dir.
  The file is written atomically and is `0600` on Unix. It is outside the repo, and `.env*` is
  git-ignored.
- **Requests.** Keys are sent as headers (`X-Goog-Api-Key`), never in URLs. reqwest marks them
  sensitive. A `cfbdKey` left by the removed CollegeFootballData adapter (ez-008) is ignored on
  load and dropped from the file on the next save.
- **Debug output.** `Secret` and the settings `Secrets` struct have redacted `Debug`, and
  `Secret` also has a redacted `Display`. A test formats the whole settings struct with `{:?}`
  and checks for the keys.
- **Errors.** HTTP errors name only the host, with credentials stripped. Toasts are scrubbed
  for **both** keys. A header value that can't be sent fails without echoing it.
- **Logging.** The shell has exactly one `println!`, the smoke-test line, which prints counts
  and the mode. A test fails if another print is added.
- **Diagnostics (ez-064).** Settings › Diagnostics and its Copy report show source labels and
  kinds only. `redactDiagText` (`src/lib/diagnostics.ts`) strips URLs, query strings, tokens,
  passwords and keys, following the same host-only discipline as `health.rs`. The log of removed games
  (`Session::removals`, ez-087) is saved with the session. It names the game or the stream's title, never
  an address, and the same redaction runs over it.

## Findings (hardening pass 1)

| # | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| 1 | High | `add_channel` trusted the whole channel object from the webview. A compromised UI could clear the DRM flag on a copy-protected channel or add raw headers | The shell caches the channels it read; saving only uses that copy (since ADR-014 through `save_source`, which holds the preview's lineup) | `runtime::copy_protected_channels_are_refused` |
| 2 | High | The local streaming-server port was refused only for manifest URLs. A stream URL, playlist entry or redirect could still reach it | Refused for every URL, and checked on every redirect hop | `url::rejects_…`, `net::redirect_hops_are_checked`, fuzz |
| 3 | Medium | Redirects were followed without checks: cross-host (forwarding the video API key header), https → http, odd targets | Custom redirect policy. Keyed requests stay on the same host | `net::redirect_hops_are_checked`, `url::redirects_follow_the_same_rules`, fuzz |
| 4 | Medium | URLs with credentials were accepted, stored in plain text, and their userinfo appeared in error messages | Rejected; `host_of` strips userinfo | `url::rejects_…`, `net::host_only_in_messages` |
| 5 | Medium | Add-on `proxyHeaders` and M3U headers were passed through unchecked (CR/LF, `Host`, `Cookie`, …) | `clean_headers` everywhere headers enter or leave | `sources::untrusted_headers_are_cleaned`, fuzz |
| 6 | Medium | Loose URL parsing: control characters, out-of-range ports silently ignored, numeric/hex host forms that bypass the local check, non-ASCII hosts | Strict host and port rules; wider local-range detection | `url::rejects_…`, `url::private_ranges`, fuzz |
| 7 | Low | The settings `Secrets` struct derived `Debug`, so a stray `{:?}` would print keys | Redacted `Debug` | `settings::debug_output_never_contains_keys` |
| 8 | Low | Error toasts scrubbed only the CFBD key | Scrub both keys | (code review; covered by the host-only error format) |
| 9 | Low | Every app command was callable without an ACL; `core:default` granted window, app, path, menu and tray APIs; `core_version` was exposed but unused | App-manifest ACL; only the declared commands (17 at the time, 23 now) plus listen/unlisten for `main`; unused command removed | `security_tests::*`, smoke deny check |
| 10 | Low | CSP allowed inline styles and remote images, `base-uri 'self'`, and had no `form-action` or `frame-ancestors` | Tightened; separate `devCsp` | `security_tests::production_csp_is_tight`, `dev_csp_only_relaxes…` |
| 11 | Low | Provider windows could navigate to non-http schemes; the tile index wasn't bounded | `on_navigation` allows http(s) only; tile < 8 | (shell code; needs a display to test) |
| 12 | Low | Webview string arguments were unbounded | 256-byte cap | (shell code) |
| 13 | Low | Video embeds weren't sandboxed | `sandbox` attribute | (UI code) |
| 14 | Info | Sources loaded from `settings.json` weren't re-validated | `Session::sanitize` on load drops sources that fail and cleans headers | `settings::hand_edited_settings_are_sanitized_on_load`, `sources::sources_loaded_from_disk_are_rechecked` |

## Auto updater (2026-12-06, ADR-013)

Mirrors Texture Manager 2 (`docs/RELEASING.md`).

- **Network.** One check per launch (1.5 s after settings load) and on "Check for updates": a GET of
  `https://github.com/lspectraa/EndZone/releases/latest/download/latest.json` (desktop) or `android-latest.json`
  (Android), following GitHub's redirect to its release-asset hosts. The download goes to the same hosts. The Android
  app accepts only `objects.githubusercontent.com` and `release-assets.githubusercontent.com` there, not other
  `githubusercontent.com` names. Nothing is
  sent beyond what any HTTPS request carries (IP address, user agent `EndZone/<version>` on Android); no identifiers,
  no settings, no sources. It is not telemetry, and EndZone has no other phone-home of its own. ML Kit on Android is
  the one library that reports to its maker (below).
- **Desktop integrity.** The Tauri updater plugin refuses any installer whose minisign signature doesn't verify
  against the public key in `tauri.conf.json`. The private key lives only in the owner's `~/.tauri/endzone.key` and
  the `TAURI_SIGNING_PRIVATE_KEY` Actions secret; `.gitignore` blocks `*.key`, `*.jks` and `*.keystore`, and
  `release_config_tests.rs` checks that. The real public key is committed, and `release_config_tests.rs` pins its
  exact value: changing it would leave every installed copy unable to verify updates.
- **The release workflow keeps the signing keys apart** (Dec 31 audit, E1; `docs/RELEASING.md`). Every action in
  `publish.yml` is pinned to a commit SHA and the workflow token is read-only unless a job needs more. The Android key
  can never be replaced, so only one step sees it, in a job that runs no third-party action and no npm, cargo or Gradle
  code; the keystore file is deleted right after signing. The updater key goes to the pinned `tauri-action` step, which
  also builds the app, so code in that build could still read it.
- **Android integrity.** The manifest is **not signed** (as in TM2): its integrity rests on HTTPS to GitHub, checked
  against the bundled public roots only (a CA the user added is not trusted for updates), and on the repository's
  release permissions. The APK URL must be exactly `https://github.com/lspectraa/EndZone/releases/download/v<version>/EndZone-<version>-android-aarch64.apk`
  for the manifest's own version, and every redirect must stay on this repository's release path or GitHub's
  release-asset hosts (https, no credentials, default port). The URL and SHA-256 are held in the shell from its own
  check; the webview can't supply them. The APK is streamed to `cache/updates/update.apk.partial`, hashed, and renamed
  only when its SHA-256 matches the manifest; the install command accepts only that file. Before the installer opens,
  the Kotlin plugin (`ApkIdentity.kt`) refuses an APK whose package name or signing certificates differ from the
  installed app's or whose version isn't higher; Android itself then refuses an update not signed with the installed
  app's key. A signed Android manifest (minisign, like the desktop) needs a release-workflow step and is an open item.
- **Permissions.** Desktop: `updater:default` (check, download, install) and `process:default` (exit, relaunch), in
  `desktop.json` only. Android: `REQUEST_INSTALL_PACKAGES` (the user still allows "Install unknown apps" and confirms
  the system prompt) and one non-exported FileProvider whose only root is `cache/updates/`.
- **Releases** are drafts until a person publishes them; the release workflow runs only on `v*` tags or by hand.

## Google ML Kit on Android

The Android app reads scorebugs with Google's ML Kit Text Recognition v2 (`ScorebugOcrPlugin.kt`). The desktop app
doesn't contain it.

- **The pictures stay on the phone.** The Latin model is in the APK, and Google states that the input is processed
  fully on the device.
- **ML Kit sends Google usage and performance metrics about itself.** Google's
  [data disclosure](https://developers.google.com/ml-kit/android-data-disclosure) lists the phone's manufacturer, model
  and OS version, the app's package name and version, an installation ID that isn't meant to identify a person or a
  device, latency, the format, resolution and size of the input, and event and error codes. It says they are used for
  diagnostics and usage analytics, and go over HTTPS. ML Kit may also contact Google for things like bug fixes.
- EndZone adds nothing to it. What this app really sends has not been measured.
- Google's [terms](https://developers.google.com/ml-kit/terms) make the app tell its users. The README, this page and
  Settings › About on the phone do, and `android_config_tests.rs` checks that they still do.

## Accepted risks and open items

- **Broad `media-src` and `connect-src` (`http:`/`https:`).** User streams require them; see
  the CSP section.
- **"Local" is a label, not a block.** Tuners and relays are on the LAN by design, so private
  addresses are allowed; only the streaming-server port is refused. Every URL fetched comes
  from the user or from a source the user added, so there is no server-side SSRF surface.
- **Windows file permissions.** `settings.json` relies on the per-user profile ACL. No
  explicit DACL is set.
- **Corrupt settings file.** It loads as defaults and is overwritten on the next save, losing
  the user's sources. Backlog item 8 covers this (versioned schema, corrupt-file backup).
- **Provider-window popups.** These windows may open popups (Tauri's default behaviour, which
  some sign-in flows need). Popups don't get IPC either, because the capability names only
  `main`.
- **Main-window navigation.** The main window isn't navigation-locked beyond the CSP. A
  remote page loaded there would have no IPC, since there is no `remote` capability.
- **Android cleartext, mixed content and user-added CAs.** Allowed in every build type by the
  owner's choice (see the IPC section). Someone who can install a CA on the phone can read
  the app's https traffic; that is the same trust the phone's browser gives that CA.
- **Generated WebView client.** Tauri's generated `RustWebChromeClient.kt` (git-ignored,
  regenerated per build) still names a `.fileprovider` authority for camera capture from
  `<input type=file capture>`. Since the updater (ADR-013) the app declares that authority, but
  its only root is `cache/updates/`, which doesn't hold camera files, and the UI has no file
  inputs (`android_config_tests::the_ui_has_no_file_inputs`), so that path stays unreachable.
- **Smoke hook.** `ENDZONE_SMOKE_EXIT_MS` is honoured in all builds. It only exits the app
  after a delay and prints counts.
- **npm advisories.** `npm audit --omit=dev` reports 0. The full `npm audit` reports 7
  moderate advisories, all in dev-only tooling.
- **Rust advisories.** `cargo audit` isn't installed in this environment, so Rust
  dependencies haven't been scanned. Run it before release.
- A user-added feed whose public host name resolves to a private address is fetched; there is
  no resolve-time check, as for every other user URL today.
- **Picture downloads (logos, news and clip pictures) connect to public addresses only** (through a
  proxy, best effort: see the next item). A host name is checked when it resolves
  (`imgcache::PublicDns`, Dec 10 E10). The HTTP client dials an IP literal without asking the
  resolver, so `data::parse::https_logo` refuses a non-public literal itself
  (`sources::url::ip_literal_is_public`, 2026-12-11 audit E1) on the first request and on
  every redirect hop: private, loopback, link-local and cloud-metadata addresses, carrier NAT,
  benchmarking, multicast and reserved space, IPv6 outside 2000::/3, Teredo, documentation, and
  IPv4 inside IPv6 (mapped, compatible, NAT64, 6to4) checked as IPv4. Tests:
  `imgcache::tests::the_client_dials_a_literal_address_without_asking_its_resolver`,
  `a_non_public_literal_address_is_refused_before_any_connection`,
  `literal_addresses_follow_the_public_rule_in_the_cache_and_on_redirects`,
  `parse::tests::https_logo_refuses_non_public_ip_literals`.
- **Through a proxy the host check is best effort (2026-12-12 audit E1).** The picture client
  uses the proxies reqwest finds: `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` and `NO_PROXY` from
  the environment, and on macOS and Windows desktop builds also the OS proxy settings (reqwest's
  `system-proxy` feature is on there through `tauri-plugin-updater`'s default features). Through
  a proxy reqwest sends `CONNECT host:443` and the proxy looks the picture's host up, so
  `PublicDns` sees only the proxy's own name. EndZone can't see an OS-set proxy, so every host is
  looked up here first, proxy or not, on the first request and on every redirect hop
  (`PublicDns::check_proxied`), and refused unless it has a public address; the proxy's name
  gets no exception as a picture host. The proxy's own resolver is still authoritative: a name
  that answers differently there (split DNS, rebinding between the two lookups) can still reach
  an internal address through the proxy. Without a proxy the resolve-time check above holds.
  Tests: `imgcache::tests::a_proxied_picture_host_is_still_checked_for_public_addresses` (a
  loopback stand-in proxy never receives a `CONNECT` for a private host),
  `a_proxied_redirect_hop_is_checked_for_public_addresses`,
  `the_app_client_checks_hosts_first_even_with_no_proxy_in_the_environment`.

## Pass 2: data-feed errors

Data-feed failures reach the UI as a status line (`health::DataStatus`), not raw error
strings. The shell's HTTP client reports a `FetchFailure` that holds only the host and the
status code. The status message is built in the core from those two fields and run through the
key scrubber again before it goes into the snapshot. Parse errors aren't echoed, because a JSON
error can quote the response body. Player errors in the UI use fixed messages and never show
the stream URL, since stream URLs can carry access tokens. Tests: `health::tests::messages_hold_hosts_only`,
`session::tests::live_poller_backs_off_on_failures_and_reports_health`,
`runtime::tests::espn_adapter_starts_live_polling_and_keys_stay_out_of_messages`,
`src/components/FeedStatus.test.tsx` and `src/components/Tile.test.tsx`.
