# ADR-012: Android app (phone UI, four tiles, background audio and PiP)

**Status:** Accepted · 2026-12-04

## Context

Spectra wants EndZone on an Android phone (Galaxy S26 Ultra): the same director and break
detection, sized for a phone, able to keep the game you hear playing with the screen off or in
picture-in-picture, and installable from the same repo with Cursor. A handoff and a research
report proposed several options; Spectra decided the points below, and they override both.

## Decision

1. **One repo, one shell.** Tauri 2 mobile target. `src-tauri/gen/android` is committed;
   `tauri.android.conf.json` holds the Android overrides. Capabilities are split into
   `default.json` (every platform), `desktop.json` (provider windows) and `mobile.json`
   (`mobile_media`, Android only). The app identifier is unchanged.
2. **A separate phone UI** (`src/mobile`), chosen at boot (`src/mobile/boot.ts`: Android app, or
   `?mobile=1` / `localStorage` `endzone.ui`). The desktop UI is unchanged. Floodlight tokens in
   `src/theme/mobile.css`, angular menus with readable type, reduced motion respected, real
   logos with the monogram fallback.

   *Amended 2026-12-29 (ez-072):* a tile's menu is a rotary disc in a bottom corner, not a full-screen
   list of slabs. Taking a tile off has to be held, or confirmed with a keyboard, a controller or a screen
   reader. The manifest asks for `VIBRATE`, which the ring's ticks need in a WebView.

   *Amended 2026-12-26 (ez-040):* the player for one stream is gone. Watch on Live opens Multiview, and a
   double tap focuses that game and leaves the others on screen. Sideways the games fill the screen and there is no
   navigation. Each way of holding the phone has a layout of its own, Auto until the user picks one.
   Upright: Auto, 1×N, 2×2. Sideways: Auto, 2×1, Focus, 1+2, 1+3 and 2×2.
   Live and Multiview stay separate tabs. The desktop keeps Live and Multiview apart.

   *Amended 2026-12-26:* a double tap on Multiview makes that game the program and gives it the audio.
   The other games stay on screen. Show only this game remains in the tile menu.
3. **No provider sign-in on the phone.** `open_provider_window` is desktop-only (cfg + the
   desktop capability); those tiles say "Opens on the desktop".
4. **Streams are never blocked.** Cleartext is allowed in debug and release
   (`usesCleartextTraffic`, a network security config for all domains trusting system and user
   CAs), the WebView allows mixed content, and there are no source restrictions (the 2026-11-28
   removal stands).
5. **TLS:** on Android the shell uses rustls with `webpki-root-certs` in `net.rs` and
   `logos.rs`; desktop TLS is unchanged.

   *Amended 2026-12-05 (Dec 4 audit, E7):* the Android root set is the bundled webpki roots
   **plus** every certificate in the phone's `AndroidCAStore` (system and user-added CAs), read
   once over JNI (`android_ca.rs`), validated by rustls and de-duplicated, so a CA the user
   installed is trusted by Rust fetches as it already was by the WebView. This only adds trust;
   if the store can't be read the bundled roots still work, and nothing panics.
6. **Four tiles at most, no held queue.** A deterministic slot layer decides which tiles play:
   FeatureScore order; a swap must beat the weakest screen by the director's switch margin;
   20 s protection after a swap; 3 min grace for a screen in a commercial, at halftime or in
   another stoppage, 30 s for a tile back from a commercial whose return isn't confirmed yet;
   pinned and listening tiles (and the program) are never demoted; big-moment cuts (ADR-011)
   come on at once; every director promotion shows a toast with Keep, which reverts it and
   suppresses it for the protection window. Pins always leave room for the program and the
   tile you hear, and one screen stays unpinned for the director. On mobile data the capacity
   drops to the user's choice (1, 2 or 4).

   *Amended 2026-12-05 (Dec 4 audit, E1–E5):* the layer moved from the phone UI
   (`src/mobile/lib/tileSlots.ts`) into the core (`crates/endzone-core/src/director/slots.rs`,
   run by `Engine::tick`, tunables in `SlotConfig`). It scores tiles from the director's real
   rows, so a game in a break keeps its score and gets the grace instead of counting as 0. The
   separate "sensitivity 1–7" dial is gone; the swap margin is the existing `directorMargin`
   setting (default 12). Clock restarts reset the timers, suppressions outlive a blip in the
   candidate list, and a forced cut never bounces a fresh tile straight back.

   *Amended 2027-01-01 (ez-087):* the user can take any tile off, the program and the one you hear too. The layer
   used to refuse those two, so the phone gave the role to another game first and waited for the next snapshot. The
   director holds a user's pick only while that game is on the air, so with nothing else on it took the program back
   in the same tick, and the tile never left. `remove_slot` and `swap_slot` now do all of it in one command: the
   tile leaves, and its pin, the program and the audio go to the next best game (or the one swapped in). A removed
   tile stays off for `remove_ms` and a swapped-out one for `protect_ms`. For that time the director doesn't pick it
   either, for a cut or a big moment, unless the user asks for it (Listen, Watch, a tap or a pin).

   *Amended 2027-01-01 (ez-088):* a removed tile also closes, and its game's own stream leaves Sources
   ([ADR-019](../adrs/019-old-games.md), rule 12). `remove_ms` is left for a tile with no stream and a stream this
   phone can't play. Swap is unchanged.

   *Amended 2026-12-26 (ez-040):* Keep is a button on the promoted game for 8 s, with the stamp. The lane at
   the bottom of the screen is for errors only, as Spectra asked.
7. **Volume:** the phone's standard media stream (`STREAM_MUSIC`, `USAGE_MEDIA`); no remote
   playback volume provider. One master EndZone volume + mute on top; auto-mute and unmute stay.
8. **Background audio and PiP** through a Kotlin plugin: a foreground `mediaPlayback` service
   with a media session and notification (FOREGROUND_SERVICE, FOREGROUND_SERVICE_MEDIA_PLAYBACK,
   POST_NOTIFICATIONS), audio focus and becoming-noisy handling, the WebView kept running past
   `onPause`/`onStop` while needed, PiP with 16:9, auto-enter on 12+ and `onUserLeaveHint`
   before, and a JS event for the PiP layout.
9. **Scorebug OCR on Android:** ML Kit Text Recognition v2 with the bundled Latin model, same
   bands and result shape as the desktop readers; the core reader is the fallback.

   *Amended 2026-12-26 (ez-040):* the core reader is no longer the fallback on Android. In release builds R8
   had removed the constructors ML Kit finds by reflection, so every read failed and the fallback read every
   game, badly: `0:07` for `6:46`, and commercials during play. The keep rule is in `proguard-rules.pro`, and
   a test reads it. A failed read now skips the frame, because no answer is better than a wrong clock.
   That the core reader makes `:7` out of that `6:46` was tried on the phone's own screenshot. That R8 is why
   ML Kit failed comes from the build's settings, the Android Gradle Plugin 9 release notes and the same
   failure in other projects. A release build on a phone still has to confirm it.

   *Amended 2026-12-30 (ez-077):* ML Kit reads the pictures on the phone, but it sends Google usage and
   performance metrics about itself. The README, `docs/SECURITY.md` and Settings › About say so. Cutting the
   metrics out of the library is an open decision.
10. **Tooling:** `.vscode` launch/tasks extended (desktop entries kept), `scripts/android-dev.ps1`
    (PowerShell) and `scripts/android.mjs` (cross-platform), `adb reverse` + `adb install`, npm
    `android:*` scripts. Debug signing only in the repo; an optional, git-ignored
    `keystore.properties` signs releases.

    *Amended 2026-12-05 (Dec 4 audit, E6, E8, E12):* a release build without a complete
    `keystore.properties` now fails (`checkReleaseSigning`) unless a debug-signed sideload build
    is asked for explicitly (`ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1`,
    `-Pendzone.allowDebugSignedRelease=true`, or `npm run android:build:sideload`). The Gradle
    download is pinned with `distributionSha256Sum`. Backups are off and every backup domain is
    excluded, so `settings.json` and its keys never leave the phone. `npm run clippy:android`
    lints the Android-only Rust code; wiring it into CI is the owner's call.

    *Amended 2026-12-30 (ez-077):* the release key can also come from the `ENDZONE_ANDROID_*` environment
    variables; `keystore.properties` wins when both are there, and an incomplete setup of either kind still
    fails. The app targets API 36 and compiles against 37: for apps that target 37, Android 17 blocks the home
    network until the user grants `ACCESS_LOCAL_NETWORK`, which goes against point 4.

## Consequences

- The phone runs the same engine and snapshot as the desktop; only the presentation and the
  4-tile choice differ, so director fixes reach both.
- The media plugin and the OCR plugin are reached only through shell commands
  (`mobile_media`, the existing frame path). No Kotlin plugin command is granted to the
  webview.
- The WebView keeps decoding while the app is in the background with a session up; battery use
  follows. The session only runs with background audio on (Settings › Phone).
- Raw MPEG-TS needs mpv, which the phone doesn't have; those tiles say so.
- Device behaviour (background audio, PiP, focus, OCR quality, muted offscreen autoplay in the
  WebView) needs testing on the S26 Ultra; see the checklist in [docs/android.md](../android.md).
  A native ExoPlayer audio fallback is not built; it is the follow-up if the WebView stops
  playing in the background on the device.
