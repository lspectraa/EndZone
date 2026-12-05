# Security and IPC surface

This covers what the desktop shell exposes to the webview, how untrusted input is handled, and
how API keys are kept out of logs. It records the hardening pass 1 audit (2026-11-15): each
finding, its fix, and the test that keeps it fixed. EndZone has no server, no accounts and no
telemetry. The threat model is a local desktop app that fetches URLs the user typed, plus
responses from add-ons, tuners and playlists, which are untrusted input.

## Trust boundaries

| Boundary | Trusted? | Where it's enforced |
|---|---|---|
| Webview → shell (IPC commands) | **No.** Treat it as possibly compromised (an XSS in the UI, a hostile embed) | `src-tauri/src/lib.rs` commands; `capabilities/{default,desktop,mobile}.json`; `build.rs` ACL |
| Add-on manifests, catalogs, stream lists | No | `endzone-core/src/sources/addon.rs` |
| Tuner `discover.json` / `lineup.json`, M3U playlists | No | `endzone-core/src/sources/lineup.rs` |
| URLs the user types | Validated, not trusted | `endzone-core/src/sources/url.rs` |
| HTTP redirects | No | `src-tauri/src/net.rs` + `url::redirect_allowed` |
| `settings.json` on disk | Re-checked on load | `src-tauri/src/settings.rs`, `Session::sanitize` |
| Provider windows (service pages) | No. They get no IPC at all | Capability scoped to `main`; navigation limited to http(s) |

## IPC surface

The shell exposes **18 commands** (17 in pass 1; pass 2 added `retry_data`, which takes no
arguments and only clears the data-feed backoff), and the UI calls every one of them (a test
checks this against `src/bridge/tauri.ts`; the Android app adds `mobile_media`, called from
`src/bridge/mobileNative.ts`):

- **Engine:** `get_snapshot`, `engine_command`
- **Settings:** `get_settings`, `save_settings`, `set_secret`
- **Data feed:** `retry_data`
- **Sources:** `list_sources`, `add_stream_url`, `read_manifest`, `read_channel_streams`,
  `add_addon_stream`, `read_tuner`, `import_m3u`, `add_channel`, `remove_source`,
  `assign_source`
- **Outside the app:** `open_external`, `open_provider_window` (desktop only)
- **Phone:** `mobile_media` (Android only; validated tagged enum, text ≤ 160 characters)

How the surface is controlled:

- **ACL.** `build.rs` declares the commands through `tauri_build::AppManifest`, so Tauri's ACL
  covers them. A command runs only if a capability grants `allow-<command>`.
- **The capabilities** apply to the `main` window only. `default.json` (every platform) grants
  the shared commands plus `core:event:allow-listen` and `core:event:allow-unlisten`;
  `desktop.json` adds `open_provider_window` on Linux, macOS and Windows; `mobile.json` adds
  `mobile_media` on Android only (2026-12-04, ADR-012). None grants `core:default` (window, app,
  path, menu or tray APIs), plugin permissions or `remote` origins. The Android media and OCR
  plugins (Kotlin) are reached from Rust only; their plugin commands are not granted.
- **Android network.** Cleartext and mixed content are allowed on purpose (the user's own
  streams play as on the desktop): `usesCleartextTraffic`, a network security config for all
  domains trusting system and user CAs. The CSP is the same as on the desktop.
- **The opener plugin** runs from Rust only (`open_external`, http(s) URLs only). The webview
  has no `opener:*` permission.
- **Verified in the real shell.** The headless smoke run prints `ui_ipc_calls=N`, the number
  of webview `get_snapshot` calls that went through. With the capability as shipped it was 1.
  With `allow-get-snapshot` removed it was 0, so the ACL denies ungranted commands.

Input checks on the commands:

| Command | Checks |
|---|---|
| all string args | ids, names, hints and the game id are capped at 256 bytes before any work is done |
| `add_stream_url` | strict URL rules (below); the hint is cleaned and capped |
| `read_manifest`, `read_channel_streams`, `add_addon_stream` | manifest URL rules. The channel id is percent-encoded into the path. An added stream comes from the shell's own cached triage, or a fresh fetch, never from the UI |
| `read_tuner` | bare host only. The lineup URL the tuner reports is validated |
| `import_m3u` | 2 MiB cap; every channel validated |
| `add_channel` | only a channel the shell itself just read from a tuner or playlist (matched by URL). The shell's copy is used, so the UI can't invent a URL, clear a channel's DRM flag or add headers |
| `save_settings` | known keys only; ranges clamped; feed URLs validated; ESPN needs the acknowledgement |
| `set_secret` | ≤ 256 characters, no control characters. It never returns the value; the UI only gets "set (…last 4)" |
| `open_external` | http(s) only, strict URL rules |
| `open_provider_window` | strict URL rules, tile < 8. The window navigates only to http(s) and has no IPC |

## Content Security Policy

Production (`app.security.csp`):

```text
default-src 'self' ipc: http://ipc.localhost; script-src 'self'; style-src 'self';
img-src 'self' data: blob: ezlogo: http://ezlogo.localhost; font-src 'self';
media-src 'self' blob: data: http: https:;
connect-src 'self' ipc: http://ipc.localhost http: https:; frame-src https://www.youtube-nocookie.com;
worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

- **No inline or eval script, and no inline style.** React's `style={{…}}` goes through
  CSSOM, which CSP allows.
- **Remote images are not allowed.** Team logos from the data feeds (on by default since the
  ADR-003 amendment of 2026-11-17) are downloaded by the shell, not the webview, and served from
  the local cache through the `ezlogo:` URI scheme (`http://ezlogo.localhost` is the same scheme
  as Windows/Android webviews spell it). That scheme is the only `img-src` addition. Earlier
  builds allowed `img-src https:` so feed logos could load straight from the feed's image host;
  that allowance is gone.
- **Logo cache** (`src-tauri/src/logos.rs`): https only on every hop (at most 3 redirects, each
  re-checked by the core URL rules: no credentials, no local hosts), no cookies, 10 s timeout,
  512 KiB per file, the body must sniff as PNG/JPEG/GIF/WebP (no SVG is ever served, whatever
  the server says), at most 3 downloads at once, 48 MiB total with oldest-first eviction,
  re-fetch after 7 days (the cached file keeps being served meanwhile) and a 30-minute back-off
  after a failure. Files live in the app cache dir under `logos/`, named by a hash of the URL;
  the scheme handler only answers 32-hex-digit keys, sends `X-Content-Type-Options: nosniff`
  and re-sniffs the file. The UI's `safeLogoSrc` only accepts those local URLs (and inline
  `data:image/…` for the browser demo's generated placeholders).
- **Only the privacy-enhanced video embed can be framed.** Both embeds also carry
  `sandbox="allow-scripts allow-same-origin allow-presentation"`, which blocks popups,
  top-level navigation and forms.
- **The one broad allowance:** `media-src` and `connect-src` allow `http:` and `https:`.
  Streams are on hosts the user chooses, and hls.js fetches playlists and segments with
  XHR/fetch. Tuners on the LAN are plain http.
- **`devCsp`** is the same policy plus `style-src 'unsafe-inline'` and
  `ws://localhost:1420`, because the Vite dev server injects styles and uses an HMR socket.
  A test checks that it differs only in those two places.
- **Tests:** `src-tauri/src/security_tests.rs` checks every directive above, checks that no
  dangerous switches are set (asset protocol, `withGlobalTauri`, remote IPC, extra tauri
  features), and checks that the command list matches across `build.rs`,
  `generate_handler!`, the capability and the UI bridge.
- **Checked in the real webview:** the custom-protocol build renders the full Control Room
  under this CSP in the Xvfb smoke run.

## Untrusted input rules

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

- **Storage.** Keys (CFBD, video API) live only in `settings.json` in the OS app-config dir.
  The file is written atomically and is `0600` on Unix. It is outside the repo, and `.env*` is
  git-ignored.
- **Requests.** Keys are sent as headers (`Authorization: Bearer`, `X-Goog-Api-Key`), never in
  URLs. reqwest marks them sensitive.
- **Debug output.** `Secret` and the settings `Secrets` struct have redacted `Debug`, and
  `Secret` also has a redacted `Display`. A test formats the whole settings struct with `{:?}`
  and checks for the keys.
- **Errors.** HTTP errors name only the host, with credentials stripped. Toasts are scrubbed
  for **both** keys. A header value that can't be sent fails without echoing it.
- **Logging.** The shell has exactly one `println!`, the smoke-test line, which prints counts
  and the mode. A test fails if another print is added.

## Findings (hardening pass 1)

| # | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| 1 | High | `add_channel` trusted the whole channel object from the webview. A compromised UI could clear the DRM flag on a copy-protected channel or add raw headers | The shell caches the channels it read; `add_channel` only accepts one of those and uses the shell's copy | `runtime::copy_protected_channels_are_refused` |
| 2 | High | The local streaming-server port was refused only for manifest URLs. A stream URL, playlist entry or redirect could still reach it | Refused for every URL, and checked on every redirect hop | `url::rejects_…`, `net::redirect_hops_are_checked`, fuzz |
| 3 | Medium | Redirects were followed without checks: cross-host (forwarding the video API key header), https → http, odd targets | Custom redirect policy. Keyed requests stay on the same host | `net::redirect_hops_are_checked`, `url::redirects_follow_the_same_rules`, fuzz |
| 4 | Medium | URLs with credentials were accepted, stored in plain text, and their userinfo appeared in error messages | Rejected; `host_of` strips userinfo | `url::rejects_…`, `net::host_only_in_messages` |
| 5 | Medium | Add-on `proxyHeaders` and M3U headers were passed through unchecked (CR/LF, `Host`, `Cookie`, …) | `clean_headers` everywhere headers enter or leave | `sources::untrusted_headers_are_cleaned`, fuzz |
| 6 | Medium | Loose URL parsing: control characters, out-of-range ports silently ignored, numeric/hex host forms that bypass the local check, non-ASCII hosts | Strict host and port rules; wider local-range detection | `url::rejects_…`, `url::private_ranges`, fuzz |
| 7 | Low | The settings `Secrets` struct derived `Debug`, so a stray `{:?}` would print keys | Redacted `Debug` | `settings::debug_output_never_contains_keys` |
| 8 | Low | Error toasts scrubbed only the CFBD key | Scrub both keys | (code review; covered by the host-only error format) |
| 9 | Low | Every app command was callable without an ACL; `core:default` granted window, app, path, menu and tray APIs; `core_version` was exposed but unused | App-manifest ACL; exactly 17 commands plus listen/unlisten for `main`; unused command removed | `security_tests::*`, smoke deny check |
| 10 | Low | CSP allowed inline styles and remote images, `base-uri 'self'`, and had no `form-action` or `frame-ancestors` | Tightened; separate `devCsp` | `security_tests::production_csp_is_tight`, `dev_csp_only_relaxes…` |
| 11 | Low | Provider windows could navigate to non-http schemes; the tile index wasn't bounded | `on_navigation` allows http(s) only; tile < 8 | (shell code; needs a display to test) |
| 12 | Low | Webview string arguments were unbounded | 256-byte cap | (shell code) |
| 13 | Low | Video embeds weren't sandboxed | `sandbox` attribute | (UI code) |
| 14 | Info | Sources loaded from `settings.json` weren't re-validated | `Session::sanitize` on load drops sources that fail and cleans headers | `settings::hand_edited_settings_are_sanitized_on_load`, `sources::sources_loaded_from_disk_are_rechecked` |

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
- **Smoke hook.** `ENDZONE_SMOKE_EXIT_MS` is honoured in all builds. It only exits the app
  after a delay and prints counts.
- **npm advisories.** `npm audit --omit=dev` reports 0. The full `npm audit` reports 7
  moderate advisories, all in dev-only tooling.
- **Rust advisories.** `cargo audit` isn't installed in this environment, so Rust
  dependencies haven't been scanned. Run it before release.

## Pass 2: data-feed errors

Data-feed failures reach the UI as a status line (`health::DataStatus`), not raw error
strings. The shell's HTTP client reports a `FetchFailure` that holds only the host and the
status code. The status message is built in the core from those two fields and run through the
key scrubber again before it goes into the snapshot. Parse errors aren't echoed, because a JSON
error can quote the response body. Player errors in the UI use fixed messages and never show
the stream URL, since stream URLs can carry access tokens. Tests: `health::tests::messages_hold_hosts_only`,
`session::tests::live_poller_backs_off_on_failures_and_reports_health`,
`runtime::tests::cfbd_key_and_adapter_start_live_polling_without_leaking_the_key`,
`src/components/FeedStatus.test.tsx` and `src/components/Tile.test.tsx`.
