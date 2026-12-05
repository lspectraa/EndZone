# EndZone on Android

The Android app is the same EndZone (same Rust core, shell and engine), with a phone UI
(`src/mobile`) built for a 6–7" screen: a 1 + 3 or 2 × 2 multiview of at most **four** playing
tiles, a Player view, background audio and picture-in-picture. Decisions are in
[ADR-012](adr/ADR-012-android.md).

> Status: built and checked on the build machine (unit tests, the debug APK build, browser
> captures of the phone UI at 412 × 915). The items marked **needs a device test** below have not
> been run on a phone yet.

## What you get on the phone

| Area | Phone | Desktop |
|---|---|---|
| Tiles | Up to 4 playing (fewer on mobile data, see Settings › Phone) | Up to 8 |
| Layouts | 1 + 3 (program + bench) and 2 × 2 | Eight named layouts |
| Director | Same engine. The core's slot layer picks which 4 tiles are on screen: by FeatureScore, a swap must beat the weakest screen by the director's switch margin (12 by default, Settings › Director), a new tile stays at least 20 s, a screen in a commercial, at halftime or in a delay keeps its place for 3 min (30 s just after a commercial until the return is confirmed), pinned tiles and the tile you hear are never taken off, big-moment cuts (ADR-011) come on at once. Every director change shows a toast with **Keep** (puts the old game back and holds that choice) | Director picks the featured tile |
| Audio | One EndZone volume + mute on top of the phone's media volume (side keys, Bluetooth) | Master volume + mute |
| Background | Keeps playing with the screen off or in another app (media notification with Mute/Unmute and Stop) — **needs a device test** | n/a |
| Picture-in-picture | The game you hear shrinks to a 16:9 window when you leave the app (auto-enter on Android 12+), with a Mute button — **needs a device test** | n/a |
| Scorebug text | ML Kit Text Recognition v2, Latin model bundled in the APK (no download); the core's own reader stays as the fallback — **needs a device test** | Windows OCR / Vision / core reader |
| Provider sign-in windows | Not offered. Those tiles say "Opens on the desktop" | Provider windows |
| Raw MPEG-TS / tuner `.ts` URLs | "Needs mpv on the desktop" (the WebView can't play them, same as desktop without mpv) | mpv backend |
| Streams | Every stream the desktop's built-in player plays: HLS and progressive over **http or https**, tuners with HLS, M3U, add-on results. No source rules; cleartext is allowed in debug and release | Same |

Controls on the multiview hide about 4 s after your last touch. A tap on hidden controls only
brings them back. Double-tap a tile for the Player; long-press for its menu (Listen, Watch full
screen, Pin, Swap game, Score sync, Remove tile).

## Prerequisites (once)

1. **Node 24**, **Rust stable** (`rustup`), and **Git**.
2. **Android Studio** (for the SDK). In *SDK Manager* install:
   - Android SDK Platform 37 (or the newest),
   - Android SDK Platform-Tools (`adb`),
   - Android SDK Build-Tools,
   - NDK (Side by side) **27.2.12479018** (r27c) or newer,
   - Android SDK Command-line Tools.
3. **JDK 17**: Android Studio's bundled JBR works (`C:\Program Files\Android\Android Studio\jbr`).
4. Environment variables (Windows: *System Properties › Environment Variables*):
   - `JAVA_HOME` = the JDK 17 folder
   - `ANDROID_HOME` = `%LOCALAPPDATA%\Android\Sdk`
   - `NDK_HOME` = `%ANDROID_HOME%\ndk\27.2.12479018`
5. `npm install`, then `npm run android:init` (checks the above and adds the Rust target
   `aarch64-linux-android`). The Gradle project in `src-tauri/gen/android` is committed; `init`
   does **not** regenerate it.

Check everything with `npm run android:doctor`.

### The phone (Galaxy S26 Ultra or any Android 8+ phone)

1. *Settings › About phone › Software information* → tap **Build number** 7 times.
2. *Settings › Developer options* → **USB debugging** on.
3. Plug in over USB-C, accept **Allow USB debugging** on the phone. `adb devices` lists it.

### Wireless debugging (no cable)

Android 11 and newer, the S26 Ultra included:

1. Phone and PC on the same Wi-Fi. *Settings › Developer options* → **Wireless debugging** on.
2. Tap **Pair device with pairing code**. On the PC: `adb pair <ip>:<pairing-port>`, then type
   the six-digit code.
3. `adb connect <ip>:<port>`, using the port on the *Wireless debugging* screen (not the
   pairing port). `adb devices` lists the phone.
4. Everything below works the same as over USB (`android:dev`, `android:install`, `android:logcat`):
   `adb reverse` runs over the wireless connection. If the phone shows a white screen anyway,
   use **Android: Dev on the phone (Wi-Fi)** (`npm run android:dev -- --wifi`), which serves Vite
   on the PC's LAN address; allow Node through the Windows firewall for private networks when it
   asks (ports 1420 and 1421).
5. Live reload (HMR) works over Wi-Fi too: Vite's HMR socket is then `ws://<PC's LAN IP>:1421`,
   which the Android dev CSP allows (`ws://*:1421`, in `src-tauri/tauri.android.conf.json`; dev
   builds only, release builds use the production CSP). If edits stop reloading, check that the
   phone can reach port 1421 on the PC.

## Run it from Cursor (or VS Code)

Open the repo folder. Run and Debug (Ctrl+Shift+D) has:

| Configuration | What it does |
|---|---|
| **Android: Dev on the phone (USB)** | `npm run android:dev`: finds the phone (USB first), sets `adb reverse` for 1420/1421, runs `tauri android dev --host 127.0.0.1`. Edits reload on the phone |
| Android: Dev on the phone (Windows PowerShell) | Same flow in PowerShell (`scripts/android-dev.ps1`, TM2-style); starts an emulator only if no phone is online and an AVD exists |
| Android: Dev on the phone (Wi-Fi) | Phone and PC on the same network, no `adb reverse` |
| Android: Build debug APK | `npm run android:build:debug` |
| Android: Install debug APK | `npm run android:install` (`adb install -r`) |
| Android: Build release APK | `npm run android:build` |
| Android: Logcat | `npm run android:logcat` (EndZone, Tauri and WebView logs) |
| Phone UI in the browser (?mobile=1) | Vite with the phone UI and the in-browser demo |

The desktop entries (Desktop app, UI only, Debug desktop shell, Replay, tests) are unchanged.
Terminal › Run Task has the same Android tasks plus `android:doctor`, `android:reverse` and
`screenshots:mobile`.

From a terminal:

```sh
npm run android:dev            # phone on USB, live reload
npm run android:build:debug    # arm64 debug APK
npm run android:install        # install it on the phone
npm run android:build          # release APK
npm run android:logcat
```

The debug APK is at
`src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`.

### A release APK

`npm run android:build` builds `.../apk/universal/release/app-universal-release.apk` for arm64
phones (the S26 Ultra is arm64).

- **Without a keystore** (default) the release APK is signed with the debug key, so it installs
  for sideloading. Fine for your own phone.
- **With your own key:** create a keystore yourself (never commit it), then put
  `src-tauri/gen/android/keystore.properties` next to `settings.gradle`:

  ```properties
  storeFile=/absolute/path/to/your-release.jks
  storePassword=…
  keyAlias=…
  keyPassword=…
  ```

  Both files are git-ignored. Switching from the debug key to your key needs an uninstall
  first (Android refuses an update signed by another key).

## Checks before a commit

The usual list in `AGENTS.md`, plus the Android-only Rust code, which `cargo clippy --workspace`
never builds (it only builds the host):

```sh
npm run clippy:android   # cargo clippy -p endzone --target aarch64-linux-android -- -D warnings
(cd src-tauri/gen/android && ./gradlew :app:testUniversalDebugUnitTest)   # Kotlin JVM tests
```

`clippy:android` (`scripts/clippy-android.mjs`) type-checks and lints everything under
`#[cfg(target_os = "android")]` / `#[cfg(mobile)]` (the TLS root set and the JNI CA-store read,
the phone command stubs) with the NDK's clang and `llvm-ar` for the crates that compile C. It
needs the Rust target `aarch64-linux-android` and the NDK (`NDK_HOME`, `ANDROID_NDK_HOME`, or the
newest `$ANDROID_HOME/ndk/<version>`), and fails on any warning. Nothing is linked. CI doesn't run
it yet: wiring it into the workflow is the owner's call.

## The phone UI in a browser

`npm run dev`, then open `http://localhost:1420/?mobile=1` (Chrome device mode, 412 × 915).
`?mobile=0` goes back to the desktop UI and `?mobile=auto` clears the choice (it is remembered
in `localStorage` as `endzone.ui`). Preview switches used by the captures:
`&tab=multiview|games|settings`, `&player=1`, `&pip=1`, `&layout=grid`, `&sheet=controls|slab|swap`,
`&page=director|phone`, `&insets=s26`, `&freeze=1`, `&logos=demo`.

`npm run build && npm run screenshots:mobile -- --out <dir>` captures 16 screens at 412 × 915
and fails on overlaps (toast vs dock, final card vs toast, stage under the nav) or clipped text.

## How it works

- **Boot.** `src/main.tsx` loads `src/mobile` (dynamic import) when `src/mobile/boot.ts` says
  so: the Tauri app on an Android user agent, or `?mobile=1`. The desktop UI is untouched.
- **The 4-tile layer** runs in the core (`crates/endzone-core/src/director/slots.rs`) on the
  engine clock: required tiles (the one you hear, the program), pins, silent fills, at most one
  margin promotion per tick, break grace, Keep = revert + suppress. The phone turns it on with
  `set_slots` and reads `snap.slots`; Keep, pin, swap, add and remove are engine commands. The
  swap margin is the director's switch margin (`directorMargin`, 0–40, default 12).
- **One wall.** All playing tiles live in one grid ordered with CSS `order`, so a stream never
  reloads when you switch between Multiview, Player and PiP.
- **Native media plugin** (`src-tauri/gen/android/.../EndZoneMediaPlugin.kt`), reached only
  through the shell command `mobile_media` (`src-tauri/src/mobile.rs`, Android capability
  `mobile.json`). Events come back as the `mobile-media` app event.
  - `MediaPlaybackService`: foreground service, type `mediaPlayback`, media session, media-style
    notification (Mute/Unmute, Stop), audio focus, wake and Wi-Fi locks while a session is up.
  - `MainActivity`: side keys on `STREAM_MUSIC`; keeps the WebView running past `onPause` /
    `onStop` while background audio is on or in PiP (wry pauses it otherwise); PiP params
    (16:9, auto-enter on 12+, `onUserLeaveHint` before that); PiP changes switch the UI to the
    PiP layout; closing the PiP window mutes.
  - Focus: a call mutes and restores; another media app mutes; headphones out mutes.
- **Scorebug OCR** (`ScorebugOcrPlugin.kt`, `src-tauri/src/ocr.rs`): the same bands as the
  desktop readers, read by ML Kit on a worker thread with a 3 s limit; a failed read falls back
  to the core reader; five failures rest the system read for a minute.
- **Network.** `network_security_config.xml` allows cleartext for all domains and trusts system
  and user CAs; the WebView allows mixed content. The shell uses rustls with the bundled
  `webpki-root-certs` on Android (TLS fix), desktop TLS is unchanged.

## Device checklist (S26 Ultra)

Run these on the phone before relying on the app; none of them has been run on a device yet.

1. Install the debug APK; the app opens on *On now* with the demo slate.
2. Add your own HLS stream (http and https) in Settings › Sources; it plays in a tile.
3. Multiview: 1 + 3 and 2 × 2; controls hide after ~4 s; a tap brings them back; double-tap
   opens the Player; long-press opens the tile menu.
4. Director: a promotion shows the toast; **Keep** puts the old game back and it stays back for
   about 20 s. A pinned tile and the tile you hear are never taken off; a new tile stays at least
   20 s; a big moment (ADR-011) comes on at once.
5. Commercial break: lower-third, audio auto-mutes, comes back on its own.
6. Background audio: with a game playing, (a) screen off and (b) switch to another app with
   Auto picture-in-picture off. Audio keeps going in both cases.
7. Notification and media session: the notification shows the game and score; Mute / Unmute
   and Stop work; the lock-screen controls and a headset's play/pause button mute and unmute.
8. Picture-in-picture: Home or swipe up with a game playing → a 16:9 window opens on its own;
   Mute in PiP works; expanding returns to the Player; closing the PiP window mutes.
9. Volume: the side keys change the media volume (also in the background); Settings › Phone
   shows the phone level; EndZone volume and mute stay on top.
10. Bluetooth: connecting a headset moves the sound to it; its buttons work (item 7);
    disconnecting it or pulling wired headphones mutes. A phone call mutes, then sound comes back.
11. Scorebug OCR: real broadcasts' scorebugs are read (score sync follows the game; logcat
    shows no repeated ML Kit errors).
12. Release build: `npm run android:build`, install it, and play an `http://` stream and a LAN
    tuner/IPTV URL. Cleartext must work in release, not just debug.
13. Rotate to landscape and back; safe areas around the punch-hole and gesture bar. Swipe the
    app away and reopen it: your sources and settings are still there. Leave it idle with the
    screen off for ~30 min with a game playing (Doze): audio keeps going, or note when it stops.
14. Battery and heat: 4 tiles on Wi-Fi for 30 min. Note the battery drop and whether the phone
    gets hot or throttles. Mobile data: only the chosen number of tiles play (Settings › Phone),
    720p cap.

## Troubleshooting

- **`adb devices` is empty:** another cable/port, accept the USB prompt, or *Revoke USB
  debugging authorizations* and plug in again.
- **Port 1420 in use:** stop the other `npm run dev` / `tauri dev`.
- **White screen in dev:** the phone can't reach Vite; re-run `node scripts/android.mjs reverse`
  (USB) or use the Wi-Fi configuration.
- **Bench tiles freeze while muted:** the Android WebView may pause muted video it considers
  off-screen; report it with logcat output (device test item).
- **Release install fails with a signature error:** uninstall the old build first (different
  signing key).
