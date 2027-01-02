# EndZone on Android

The Android app is the same EndZone (same Rust core, shell and engine), with a phone UI
(`src/mobile`) built for a 6–7" screen: a multiview of at most **four** playing
tiles (1×N or 2×2 upright; 2×1, Focus, 1+2, 1+3 or 2×2 sideways), Live and Multiview as separate tabs, background audio and picture-in-picture. Decisions are in
[ADR-012](adr/ADR-012-android.md).

> Status: built and checked on the build machine (Rust, Vitest and Kotlin JVM tests,
> `npm run clippy:android`, APK builds, browser captures of the phone UI at 412 × 915). Spectra ran
> test builds on a phone in December 2026, and the ten faults found there are fixed (ez-040). The items
> marked **needs a device test** below and most of the device checklist are still open, and no build
> signed with a release key has run on a phone.

## What you get on the phone

| Area | Phone | Desktop |
|---|---|---|
| Tiles | Up to 4 playing (fewer on mobile data, see Settings › Playback) | Up to 8 |
| Layouts | Upright: Auto, 1×N and 2×2. Sideways: Auto, the desktop arrangements that fit four games (Focus, 2×1, 1+3, 2×2), and 1+2. Each hold keeps its own choice, Auto until you pick one. Auto upright prefers 1×N. Auto sideways follows the desktop shape: 2×1 for two games. One game alone fills the screen. Auto hides a game in a commercial while another is live, so the live games take the smaller layout, and brings it back when the commercial ends. If every game is in a commercial, they stay up | Auto and eight named layouts |
| Director | Same engine. The core's slot layer picks which 4 tiles are on screen: by FeatureScore, a swap must beat the weakest screen by the director's switch margin (12 by default, Settings › Multiview), a new tile stays at least 20 s, a screen in a commercial, at halftime or in a delay keeps its place for 3 min (30 s just after a commercial until the return is confirmed), pinned tiles and the tile you hear are never taken off, big-moment cuts (ADR-011) come on at once. A game the director puts on has a stamp, and for 8 s a **Keep** button with the name of the game it replaced (puts that one back and holds the choice) | Director picks the featured tile |
| Live | One column under a top bar and one row of sports: the featured game, Recommended today (the best games for each part of the day), Your teams, headlines, Clips (play in a sheet; paused in the background, closed by picture-in-picture), the director's queue and Channels from a saved add-on (pin, Watch, put on screen). A bar over the tabs says how many games are on screen and opens Multiview. Watch opens Multiview. All games is a view of its own: every game, live, final or upcoming, and a Filters sheet (sport, league or conference, Top 25, My teams, group by, cards or rows, your teams first, Clear filters). The background follows the games (it moves half as far as on the desktop) | The same sections on one page |
| Multiview | The games on screen, edge to edge. Upright the tabs stay. Sideways the games fill the screen: nothing scrolls and there is no navigation. With no game on screen it says so and offers Live, both ways round. There is no player for one game: a double tap focuses that game and leaves the others on screen | Live and Multiview are two pages |
| A game | One button: watch it on its tile, find a stream and watch it, mark it to be added at its start, or open its page. Its `…` menu has the rest: put it on screen or take it off, select several, switch its stream, favorite a team. A tap on the card opens the game page (matchup before the start, numbers once it is on) | A button for each |
| News and feeds | One row for Top stories, Clips, My teams and Feeds. The newest story leads over its own art, then two more, the clips, and the older ones by day, with Show more past the first 60. Sport, publisher and team (your teams, or any in the news) are in a Filters sheet; what is on stands over the stories. The counts, the last update and Feed status (the desktop's Your feeds aside) are at the end, and a feed in trouble is said at the top. Feeds is Manage feeds. It has the failing-feed band with Fix it, Check all and Where stories show (Headlines on Live, Pictures on mobile data). Reorder is Move up/down in each row's menu (no drag) | Same, plus drag to reorder; no Pictures on mobile data |
| Audio | One EndZone volume + mute on top of the phone's media volume (side keys, Bluetooth) | Master volume + mute |
| Background | Keeps playing with the screen off or in another app (media notification with Mute/Unmute and Stop) — **needs a device test** | n/a |
| Picture-in-picture | The game you hear shrinks to a 16:9 window when you leave the app (auto-enter on Android 12+), with a Mute button — **needs a device test** | n/a |
| Scorebug text | ML Kit Text Recognition v2, Latin model bundled in the APK (no download). It is the only reader there: a frame it can't read is skipped — **needs a device test** | Windows OCR / Vision / core reader |
| Provider sign-in windows | Not offered. Those tiles say "Opens on the desktop" | Provider windows |
| Raw MPEG-TS / tuner `.ts` URLs | "Needs mpv on the desktop" (the WebView can't play them, same as desktop without mpv) | mpv backend |
| Streams | Every stream the desktop's built-in player plays: HLS and progressive over **http or https**, tuners with HLS, M3U, add-on results. No source rules; cleartext is allowed in debug and release | Same |

A tap on a game brings up four controls: Layout, Director, Audio and Controls. They hide about 4 s
after your last touch, on the bar too. A tap on hidden controls only brings them back. A button on a
game (It's back, Keep watching, Close now, Not a break) only does its own job: it neither shows nor hides
them.

Double-tap a game to make it the program and give it the audio; the other games stay on screen.
Long-press for its menu, a quarter disc in a bottom corner (ez-072): the left one for a tile in the left
column, the right one for any other. Its entries are on a ring that turns with the finger, one for each 18°,
with a light tick from phones that have one. A tap runs the entry it is on, in the middle or not; a press
that moves 8 px or more turns the ring and runs nothing. Back is the last entry. It has the
desktop tile menu's actions under the same conditions: Listen or Mute, Show only this game, Pin
(the director pin: a commercial yields the picture, and play returning takes it back with the audio; the slot pin keeps the tile on screen),
Not a break, It's back, Keep watching and Swap in a live game (finals), Swap game (trade places
with a tile on screen, or pick a game off screen), Picture (Use default, Fit, Fill, Stretch, Zoom, 4:3, 16:9, for that stream only, and Set as default),
Score sync for that tile, Reset scorebug, commercial detection off/on, Find another stream
and Sources. Remove tile (Close final) is not on the ring: it is a red chip under the names that has to be
held for 0.6 s. With a keyboard, a controller or TalkBack it asks "Remove tile?" instead, with Cancel first.
Sideways the menu also has Add a game, because the board isn't there. Remove and Swap work on the audio or program tile too: its audio moves
to the next best game (or the one you picked) in the same step. A removed game stays off until you open it again,
and its own stream leaves Sources. A channel, a network, a playlist, an add-on or a tuner stays there. Swapped out, a
game stays off for 20 seconds. With the director off, Listen and Mute are in
the tile menu, and the bottom Audio control mutes everything.

Only errors show at the bottom of the screen, above the controls, for 6 s. With a sheet, a menu or
Settings open they show on top of it. What went well ("Added", "Layout: Auto") is read out by TalkBack and
not drawn. Settings › Playback › Stream delay has buttons for the steps of its dial.

Settings has the add-on sources on top and six groups: General (dynamic background, favorites, news and
clips), Live & Scores (data, timing), Multiview (layout, director), Playback (this phone, stream
delay), Notifications and About (version, updates).

## Android versions

| | Value | Why |
|---|---|---|
| Oldest (`minSdk`) | 24, so Android 7.0 or newer | Picture-in-picture needs Android 8.0. No test on an older version than the test phone's is recorded |
| Target (`targetSdk`) | 36 (Android 16) | See below |
| Built against (`compileSdk`) | 37 (Android 17) | |

**The target stays at 36 on purpose (ez-077).** Android 17 blocks the home network for apps that target 37, until the
user grants the `ACCESS_LOCAL_NETWORK` permission. The block covers the WebView too, and connections just time out.
Tuners, playlists, add-ons and streams at home would stop working. Apps that target 36 or lower keep access through
`INTERNET`, and Google says they should not declare the new permission. Moving to 37 needs the permission in the
manifest and a prompt with an explanation first
([Google's page](https://developer.android.com/privacy-and-security/local-network-permission)).

**16 KB memory pages (ez-077).** Some phones with Android 15 or newer use them. `src-tauri/build.rs` links
`libendzone_lib.so` for them, because NDK r27 aligns to 4 KB by default and such a phone would then run the app in a
compatibility mode with a warning. To check a build, the `LOAD` lines should end in `0x4000`:

```sh
"$NDK_HOME"/toolchains/llvm/prebuilt/*/bin/llvm-readelf -lW \
  src-tauri/gen/android/app/src/main/jniLibs/arm64-v8a/libendzone_lib.so | grep LOAD
```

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

### The phone (Galaxy S26 Ultra, or any phone with Android 7.0 or newer)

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
| Android: Dev on the phone (Windows PowerShell) | Same flow in PowerShell (`scripts/android-dev.ps1`); starts an emulator only if no phone is online and an AVD exists |
| Android: Dev on the phone (Wi-Fi) | Phone and PC on the same network, no `adb reverse` |
| Android: Build debug APK | `npm run android:build:debug` |
| Android: Install debug APK | `npm run android:install` (`adb install -r`) |
| Android: Build release APK | `npm run android:build`. Needs your release keystore (below); without one it stops with an error. For a sideload build without a keystore use `npm run android:build:sideload` in the terminal |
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
npm run android:build          # release APK (needs your release key, below)
npm run android:build:sideload # release APK signed with the debug key, for your own phone
npm run android:logcat
```

The debug APK is at
`src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`.

### Release signing

`npm run android:build` builds `.../apk/universal/release/app-universal-release.apk` for arm64
phones (the S26 Ultra is arm64). Debug and release are signed differently:

| Build | Signed with | Needs |
|---|---|---|
| `npm run android:build:debug` | The Android debug key on this machine (`~/.android/debug.keystore`) | Nothing |
| `npm run android:build` | Your release key from `keystore.properties`, or from the environment | The keystore (below). **Without it the build fails** with "No release keystore: …" |
| `npm run android:build:sideload` | The debug key, as a release build | An explicit opt-in (this script sets it) |

- **Your own key (recommended for anything you keep):** create a keystore yourself (never commit
  it), then put `src-tauri/gen/android/keystore.properties` next to `settings.gradle`:

  ```properties
  storeFile=/absolute/path/to/your-release.jks
  storePassword=…
  keyAlias=…
  keyPassword=…
  ```

  All four keys must be set and `storeFile` must exist; otherwise the build stops and names
  what is missing (even with the opt-in below, so a broken keystore setup never turns into a
  debug-signed APK by accident). Both files are git-ignored.
- **The same key from the environment**, for a machine where you don't want the passwords in a file.
  It is used only when there is no `keystore.properties`:

  | Variable | Same as |
  |---|---|
  | `ENDZONE_ANDROID_KEYSTORE_FILE` | `storeFile`, an absolute path |
  | `ENDZONE_ANDROID_KEYSTORE_PASSWORD` | `storePassword` |
  | `ENDZONE_ANDROID_KEY_ALIAS` | `keyAlias` |
  | `ENDZONE_ANDROID_KEY_PASSWORD` | `keyPassword` |

  The rules are the same: with one of them set, all four are needed and the keystore must exist, or the build
  stops and names the missing variables. The file and the variables are never mixed: if the file is there, the
  variables are ignored. An empty variable counts as not set. Gradle's configuration cache
  (`src-tauri/gen/android/.gradle`, git-ignored) can keep what the build read, so delete that folder on a machine
  you share.
- **A debug-signed release, for sideloading on your own phone:** without a keystore, a release
  build is refused unless you ask for the debug key explicitly. Any of these does that:
  - `npm run android:build:sideload` (= `node scripts/android.mjs build --debug-signed`),
  - the environment variable `ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1` for any release build
    (also `npx tauri android build`),
  - the Gradle property `-Pendzone.allowDebugSignedRelease=true` when you run Gradle yourself.

  Gradle then prints a warning that the APK is debug-signed. Anyone with that machine's debug
  key can sign an "update", so don't hand such an APK to others. Updates must keep the same key:
  switching from the debug key to your own needs an uninstall first (Android refuses an update
  signed by another key), and that uninstall deletes the app's settings.
- Debug builds never check any of this.
- **Release builds in CI** (`.github/workflows/publish.yml`, `docs/RELEASING.md`): on a tag or a
  manual publish, the `build-android` job builds an unsigned arm64 APK without any secret, and the
  `publish-android` job signs it with `apksigner` and adds it to the draft release. Signing uses three
  repository secrets, `ANDROID_KEYSTORE_BASE64` (the `.jks`, base64), `ANDROID_KEY_ALIAS` and
  `ANDROID_KEYSTORE_PASSWORD` (used as store and key password, as in Texture Manager 2). Without
  all three the job fails: CI has no debug-signed fallback, and it refuses to upload an APK that is
  unsigned or signed with the debug key.
- **`ENDZONE_ALLOW_UNSIGNED_RELEASE=1`** makes that unsigned APK. It is only for the workflow: a phone doesn't
  install an unsigned APK. Together with a release key or the debug opt-in the build stops.

The Gradle download is pinned: `gradle/wrapper/gradle-wrapper.properties` carries the official
`distributionSha256Sum` from gradle.org, so a tampered or wrong distribution fails the wrapper.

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
`&tab=home|multiview|news|feeds`, `&settings=1`, `&pip=1`, `&saver=1` (battery saver on), `&layout=auto|single|1p3|grid` (both ways round),
`&fill=1|2|3` (that many games are on), `&mma=round` (a fight card), `&chrome=hidden`,
`&playoff=demo|early` (a playoff with its bracket), `&playoffs=demo|projected|partial|loading|failed|early|none` (what
Brackets opens),
`&sheet=controls|slab|swap|picture|moments`, `&page=` (with `settings=1`: `sources`, `look`, `fav`, `news`, `data`,
`bb`, `time`, `director`, `dir`, `phone`, `delay`, `alerts`, `about`), `&insets=s26`, `&freeze=1`,
`&logos=demo`, `&promo=1` (a director promotion, with its stamp and Keep button) and `&provider=N` (tile N becomes a
provider-window tile).

`npm run build && npm run screenshots:mobile -- --out <dir>` captures 51 screens at 412 × 915
(landscape ones at 915 × 412; `--only a,b` takes some of them) and fails on overlaps (an error vs the
controls or a final card, the stage under the nav), clipped text, or an app shell that scrolled. `&favs=demo` stars two demo teams
and `&feeds=failing` makes one feed fail, for the News and Manage feeds captures.

## How it works

- **News and data use.** On mobile data, feeds refresh every 30 minutes and no new news or
  clip pictures download unless "Pictures on mobile data" is on (Settings › Playback, or Manage feeds › Where
  stories show; off by default). With the app in the background, news and clip
  polling pause. Game numbers for basketball and hockey load only while the stats panel is open.
- **Boot.** `src/main.tsx` loads `src/mobile` (dynamic import) when `src/mobile/boot.ts` says
  so: the Tauri app on an Android user agent, or `?mobile=1`. The desktop UI is not loaded then.
- **State before the page.** Everything a command needs is managed in a plugin's setup hook
  (`src-tauri/src/startup.rs`), which runs before the WebView exists. The app's own `.setup()` runs after
  it, so the page could ask for its settings too early and stay on the defaults (ez-040). The page also asks
  again when the read fails (`src/lib/loadSettings.ts`).
- **The 4-tile layer** runs in the core (`crates/endzone-core/src/director/slots.rs`) on the
  engine clock: required tiles (the one you hear, the program), pins, silent fills, at most one
  margin promotion per tick, break grace, Keep = revert + suppress. Remove and swap are one command each and never
  wait for the director (ez-087). The phone turns it on with
  `set_slots` and reads `snap.slots`; Keep, pin, swap, trade places, add and remove are engine
  commands. Pin sends `toggle_pin` with `pin_slot`, so a pinned game that goes to a commercial
  yields the feature and takes it back, with the audio, when play returns. The swap margin is the director's switch margin (`directorMargin`, 0–40, default 12).
- **Focus on one game** (ez-080). Sideways, Auto shows the program alone while the core's Auto shape is `focus`: it
  scores far above the rest, or a big moment is coming up. Upright the stack stays, because a game there is already as
  wide as the phone. The switch is in Settings › Multiview.
- **One wall.** All playing tiles live in one grid ordered with CSS `order`, so a stream never
  reloads when you turn the phone, change the layout, show one game or go to PiP.
- **Native media plugin** (`src-tauri/gen/android/.../EndZoneMediaPlugin.kt`), reached only
  through the shell command `mobile_media` (`src-tauri/src/mobile.rs`, Android capability
  `mobile.json`). Events come back as the `mobile-media` app event.
  - `MediaPlaybackService`: foreground service, type `mediaPlayback`, media session, media-style
    notification (Mute/Unmute, Stop), audio focus, wake and Wi-Fi locks while a session is up.
  - `MainActivity`: side keys on `STREAM_MUSIC`; keeps the WebView running past `onPause` /
    `onStop` while background audio is on or in PiP (wry pauses it otherwise); PiP params
    (16:9, auto-enter on 12+, `onUserLeaveHint` before that); PiP changes switch the UI to the
    PiP layout; closing the PiP window mutes and ends the session, as Stop does.
  - Screen: `set_keep_awake` sets or clears `FLAG_KEEP_SCREEN_ON` on the window while a stream plays on Multiview or
    in PiP (ez-055, `src/lib/keepAwake.ts`; off in Settings › Playback). Android drops it with the window, and the
    page clears it when the app goes to the background.
  - No configuration change rebuilds the activity (ez-077). `configChanges` lists every one Android
    reports, because a rebuild reloads the page and leaves the plugin on the old activity. The WebView reads
    the font size only when it is created, so `MainActivity` passes a new one on.
  - Back on the root screen puts the app in the background, with the streams and their notification as after
    Home. Android 12 and newer do that themselves; on older versions `MainActivity` does it.
  - A session that ends before the service has reached the foreground doesn't stop it from outside, which
    Android answers with a crash. The service goes to the foreground and then stops itself.
  - Stop (notification) mutes and ends the session: the notification, the locks and background
    playback go. Turning the sound back on in the app starts a new session. Mute keeps it.
  - Focus: a call mutes and restores, unless you muted, pressed Stop or pulled the headphones
    during it; another media app mutes; headphones out mutes.
- **Scorebug OCR** (`ScorebugOcrPlugin.kt`, `src-tauri/src/ocr.rs`): the same bands as the
  desktop readers, read by ML Kit on a worker thread with a 3 s limit. A band with a number but no clock is read
  a second time at twice the size. A failed read skips the frame, and five in a row rest the
  reader for 15 s, so nothing is decided from a frame nobody could read. ML Kit's words reach the core as
  the same `ScreenWord`s as the desktop's, so the game-clock rule for commercials (ADR-007, 2026-12-05) is
  the same on the phone. ML Kit finds its parts by reflection, so R8 needs the keep rule for
  `ComponentRegistrar` in `proguard-rules.pro`; without it every read in a release build fails (ez-040,
  `src-tauri/src/android_config_tests.rs`). In logcat a failure has the tag `EndZoneOcr`. The pictures stay
  on the phone, but ML Kit sends Google usage and performance metrics about itself, with details of the phone and
  the app and an installation ID (`docs/SECURITY.md`; Settings › About says it too).
- **Network.** `network_security_config.xml` allows cleartext for all domains and trusts system
  and user CAs; the WebView allows mixed content (owner decisions, kept in release). The shell's
  own HTTP (feeds, add-ons, tuners, playlists, logos) uses rustls with the bundled
  `webpki-root-certs` **plus** the phone's `AndroidCAStore` (system and user-added CAs), read
  once over JNI (`src-tauri/src/android_ca.rs`), validated and de-duplicated
  (`src-tauri/src/net.rs`). A CA you installed for a home server works for Rust fetches as it
  does for the WebView; if the store can't be read, the bundled roots still work. Desktop TLS
  is unchanged.
- **In-app updates** (Texture Manager 2's Android updater; `docs/RELEASING.md`). The desktop
  updater plugin isn't built for Android. About 1.5 s after settings load, and from Settings ›
  About, the shell's `android_check_app_update` reads `android-latest.json` from the latest
  GitHub release (`src-tauri/src/android_update.rs`; parsing, version compare and URL checks in
  `crates/endzone-core/src/update.rs`). **Download and install** first asks whether EndZone may
  install packages (`REQUEST_INSTALL_PACKAGES`, the "Install unknown apps" setting), downloads
  the APK over https from this repository's releases on github.com and GitHub's two release-asset hosts,
  `objects.githubusercontent.com` and `release-assets.githubusercontent.com`, only (redirects included) to
  the app cache (`cache/updates/update.apk`), gives up when no data comes for 60 seconds,
  checks its SHA-256 against the manifest, and hands
  that one file to the system installer through `ApkUpdatePlugin.kt` and a FileProvider whose
  only root is `cache/updates/`. Android shows its own install prompt; nothing installs
  silently. Updates must be signed with the same release key and raise the version.
- **Backups.** `allowBackup="false"`, and the backup and data-extraction rules exclude every
  domain, so `settings.json` (with your API keys) stays out of Google cloud backup and
  device-to-device transfer. A new phone starts with empty settings.

## Device checklist (S26 Ultra)

Run these on the phone before relying on the app. The first phone test (December 2026, ez-040) didn't record
which items it covered, so treat every item as open.

1. Install the debug APK; the app opens on *Live* with the demo slate. Watch opens Multiview. Settings is the gear, not a tab.
2. Add your own HLS stream (http and https) in Settings › Sources; it plays in a tile.
3. Multiview: every layout, both ways round; controls hide after ~4 s; a tap brings them back;
   double-tap focuses that game and leaves the others on screen; long-press opens the tile menu.
   In the tile menu: the ring turns with the finger and ticks once for each entry, a tap runs any entry in
   sight, Remove tile needs the hold, and the disc is in the corner on the tile's side, clear of the
   navigation bar.
4. Director: a promotion has its stamp and **Keep**, which puts the old game back and it stays back for
   about 20 s. A pinned tile and the tile you hear are never taken off; a new tile stays at least
   20 s; a big moment (ADR-011) comes on at once.
5. Commercial break: lower-third, audio auto-mutes, comes back on its own.
6. Background audio: with a game playing, (a) screen off and (b) switch to another app with
   Auto picture-in-picture off. Audio keeps going in both cases.
7. Notification and media session: the notification shows the game and score; Mute / Unmute
   work; the lock-screen controls and a headset's play/pause button mute and unmute. Stop mutes
   and the notification goes away; Unmute in the app brings it back.
8. Picture-in-picture: Home or swipe up with a game playing → a 16:9 window opens on its own;
   Mute in PiP works; expanding returns to Multiview; closing the PiP window mutes and the
   notification goes away. With Controls or Settings open, PiP still shows only the game.
9. Volume: the side keys change the media volume (also in the background); Settings › Playback
   shows the phone level; EndZone volume and mute stay on top.
10. Bluetooth: connecting a headset moves the sound to it; its buttons work (item 7);
    disconnecting it or pulling wired headphones mutes. A phone call mutes, then sound comes back
    (it stays muted if you pressed Mute or Stop during the call).
11. Scorebug OCR, on a **release** build (a debug build never had the ez-040 fault): real broadcasts'
    scorebugs are read (score sync follows the game; logcat shows no repeated `EndZoneOcr` errors).
12. Release build: `npm run android:build` (with your keystore) or `npm run
    android:build:sideload`, install it, and play an `http://` stream and a LAN
    tuner/IPTV URL. Cleartext must work in release, not just debug.
13. Rotate to landscape and back; safe areas around the punch-hole and gesture bar. Swipe the
    app away and reopen it: your sources and settings are still there. Leave it idle with the
    screen off for ~30 min with a game playing (Doze): audio keeps going, or note when it stops.
14. Battery and heat: 4 tiles on Wi-Fi for 30 min. Note the battery drop and whether the phone
    gets hot or throttles. Mobile data: only the chosen number of tiles play (Settings ›
    Playback), 720p cap.

Added after the Dec 4 audit (also not run on a device yet):

15. Director break grace: a tile whose game goes to a commercial or halftime keeps its screen
    (no promotion toast for it) for about 3 minutes; right after the break it gets about 30 s
    before a better game can take its place.
16. Backups: with a video API key saved, `adb shell bmgr backupnow app.endzone.desktop` backs up
    nothing for EndZone (backups are off for the app), and a Smart Switch / device-to-device
    transfer to another phone does not bring the sources or the key along (the app starts empty).
17. Your own CA: install a CA certificate on the phone (*Settings › Security and privacy › More
    security settings › Install from device storage › CA certificate*) and add an **https**
    add-on, playlist or tuner whose server uses a certificate from that CA. Reading the manifest,
    importing the playlist or reading the tuner works (those requests come from Rust, not the
    WebView). The ESPN feed and team logos still load.
18. Release signing: without `keystore.properties`, `npm run android:build` stops with "No release
    keystore"; `npm run android:build:sideload` builds with a debug-key warning and the APK
    installs. With your keystore, `npm run android:build` works and `apksigner verify
    --print-certs` shows your certificate.
19. Wi-Fi live reload: `npm run android:dev -- --wifi`, edit a file under `src/mobile`, and the
    phone reloads without a rebuild.
20. Provider tiles: a source with an `externalUrl` (a service's own page) shows "Opens on the
    desktop" on its tile; nothing on the phone shows a raw "not allowed" error.
21. Phone media bridge: Settings › Playback shows the phone's media volume (not "in the Android
    app"); Settings › Notifications has the button for the playback notification until you allow it; `npm run
    android:logcat` shows no repeated `mobile_media` warnings while you play, mute and PiP.

Added with news feeds (2026-12-11; not run on a device yet):

26. Fresh install on Wi-Fi: the News tab shows built-in headlines within about a minute.
    Manage feeds lists five built-ins on and ESPN baseball off.
27. Rotate to landscape on News and Settings: the 60 px rail shows, each tab with its icon and name.
    Multiview in landscape is full screen with no rail, also with the controls up.
28. The tap pill sits in the middle of the first game and never on the seam. It hides while a final card
    shows. (Headline lists beside the games are gone since ez-040.)
29. A final: the countdown runs. Lock the screen with playback on for six minutes: the final is
    gone on return, and if it was the last game Multiview says no games are on screen.
30. Keep watching: the countdown stops. Force-stop and reopen: the kept final is still there.
31. Mobile data: no new pictures download (cached ones still show) and feeds refresh about every
    30 minutes (Manage feeds "checked N min ago"). Turning "Pictures on mobile data" on loads them.
32. Home button for 15 minutes: "checked N min ago" does not advance. It refreshes on return.
33. Picture-in-picture: no headline list inside PiP. Audio is unchanged.
34. Back: Feeds returns to News. The summary sheet closes on back. One game goes back to all of them.
35. Open article opens the system browser. Returning keeps the News scroll position.
36. A user-typed basketball or hockey board with the ESPN notice acknowledged: "The game in
    numbers" loads. Close the panel and confirm the traffic stops (data usage over five minutes).
37. TalkBack: a headline row reads the source, the age and the headline. The countdown does not
    speak every second.
38. System font size at 130 percent: lists still show only whole rows.

Desktop, by hand on Windows and macOS and through `scripts/smoke-xvfb.sh` on Linux: pictures
render through `ezimg:` (Windows `http://ezimg.localhost`), J opens News, Alt+arrow reorders
feeds, the countdown announces once at 1:00, and reduced motion stops filler rotation.

Added with the director tweaks (Dec 5; not run on a device yet):

22. Commercial from the game clock: on a decoded football or basketball stream, a commercial
    with prices, phone numbers or a promo time ("SAT 7:30") on screen goes "back after break"
    within about 10 s, and a timeout with the clock stopped stays live. The tile comes back
    when the scorebug and its clock return.
23. Highlights: after the first commercial on a stream, a replay or highlight package with the
    network's corner mark (or a REPLAY tag) keeps the tile live (the rail says "Highlight"),
    and a replay with a REPLAY tag right after a commercial brings the tile back.

Added with the auto updater (Dec 6; not run on a device yet):

24. In-app update: install release-signed vX, publish vX+1 (`docs/RELEASING.md`), open the app.
    About 1.5 s later the "Update available" banner shows; **Download and install** opens the
    "Install unknown apps" setting the first time (allow EndZone, come back, tap again), shows
    the download percentage, then the system installer. After installing, the app opens as
    vX+1 with your sources and settings. This also checks the FileProvider root
    (`cache/updates/`) on a real device.
25. Settings › About › **Check for updates** says "You are on the latest version (vX)." when
    current, and "Could not check for updates. …" in airplane mode (the launch check stays
    silent offline).

Added with the dynamic background (ez-026, 2026-12-24; not run on a device yet):

39. Live: scroll the board from the top to the last game, slowly and then fast, upright and sideways. The
    background changes with the games, scrolling stays smooth and the text stays easy to read.
40. With animations turned off in the phone's accessibility settings, the background changes at once
    and does not move with the page.
41. With power saving on, on Live, News and Settings: the background changes at once and does not move with
    the page. Turning power saving off brings the movement back without a restart (ez-033).
42. Battery and heat: Live open for 10 minutes with no game on screen, with Settings › General › Dynamic background on, then
    off. Compare the battery drop.

Added with the phone's redesign (ez-033, 2026-12-25; not run on a device yet):

43. Watch on a game without a stream: one tap says Finding…, then it is the program. Watch on two games in a
    row: the second one is the program, the first is on screen.
44. One hand, upright: the tabs and Multiview's four controls are within the thumb's reach, and the last
    game on the board and in All games is not covered by them.
45. Sideways, both ways round: the rail of News and Settings keeps clear of the camera, and Multiview's
    controls keep clear of the gesture bar.
46. TalkBack: a game reads its status, score and clock, then its names, its button ("Watch … tile 1") and
    More. Opening a page of Settings reads its name, and Back returns to the row.
47. System font size at 130 percent: the buttons on the cards, the tabs and the rows of Settings still
    show their whole words.

Added with MMA (ez-038, 2026-12-25; not run on a device yet):

48. A card on the board and its page: every bout is in the list, and the stars are easy to hit with a thumb.
49. A card on a tile while its next bout is still to come: the tile says Intermission and is muted, "It's
    back" brings the picture and the sound back, and the next bout does too.
50. Two long last names, at a system font size of 130 percent: both can be read on the board, on the card's
    page and on the tile.

Added with the phone test fixes (ez-040, 2026-12-26; not run on a device yet). Use a **release** build:

51. A live football game next to the broadcast for ten minutes: the tile's clock is the scorebug's, a real
    commercial is called a break, and no play is.
52. Settings › Live & Scores › Data: pick ESPN, accept the notice, close the app from the recent apps and
    open it again, five times. The choice is still there each time, and no error shows.
53. Sideways with 1, 2, 3 and 4 games: they fill the screen, a swipe in any direction moves nothing, and
    neither the camera nor the round corners cover a score.
54. A layout picked sideways and another picked upright: each is back when you turn the phone, and after a
    restart.
55. Upright with four games, scroll Live: the tabs stay. Watch opens Multiview, and the games play on
    without a stall.
56. Set the screen timeout to 30 seconds and leave a game playing on Multiview: the screen stays on. On Live, or with
    Settings › Playback › Keep the screen on off, it dims and locks as usual (ez-055).

Added with the release fixes (ez-077, 2026-12-30; not run on a device yet):

57. With a game playing, change the phone's font size, then its display size, then the wallpaper: the game goes
    on, nothing reloads, the text follows the new size, and the notification's buttons still work.
58. Start and stop a game quickly ten times: no crash. With the last one playing, the notification is there.
59. On Android 7 to 11: Back on Live puts the app in the background with the sound still on. The notification's
    buttons work, and opening the app shows the same screen without a reload.
60. On Android 17: a tuner, a playlist and a stream on the home network work, with no permission prompt.
61. A phone with 16 KB pages opens the app without a compatibility warning.
62. Settings › Notifications: allow the notification in the prompt, and the page says allowed at once. Turn it off
    in the phone's settings and come back: it says not allowed.
63. In-app update: turn the network off during the download. After a minute it ends with an error, and the
    button works again.

Added with the removal of old games (ez-087, 2027-01-01; not run on a device yet):

64. Leave a game on Multiview, lock the phone overnight and open the app the next day, once from the background and
    once after it was swiped away: the game is not on Multiview, not for a moment either, and its stream is not in
    Sources. Settings › About › Diagnostics says why and when it was opened.
65. Watch a game to its end: Final counts down for a minute, closes, and the stream leaves Sources.
66. Upright and sideways: with two or more games on Multiview, wait until only the big one is on the air (the others in
    a commercial, at halftime, delayed or over) and remove it. It is gone at once, another game has the sound, and it
    does not come back. Then remove the others one after the other, without waiting.

Added with Remove clearing Sources (ez-088, 2027-01-01; not run on a device yet):

67. Remove a game that is on: its stream is gone from Settings › Sources, and the game is not back after six minutes or
    after the app was swiped away and opened again. Diagnostics says "you removed it". Open the game from Live: it plays.
68. Remove a tile with a channel of a playlist or a network: it is gone from Multiview and still in Sources.

Added with the playoff bracket (ez-090, 2027-01-01; not run on a device yet):

69. During the College Football Playoff, open CFP bracket on Live, upright and sideways: one round at a time, then the
    whole tree. Turn the phone while it is open: it stays open.
70. In the bracket, tap a game and press Back: the bracket is there again, and Back once more is Live. Tap Watch on a game
    that is on: it is the main game on Multiview.
71. Open Catch me up, then a game's page: its title and close button show over the moving background.

Added with the brackets of every league (ez-091, 2027-01-01; not run on a device yet):

72. On Live, tap Brackets, the first chip. The NFL opens (or the sport you filtered to) in a second or two. In the regular
    season it says Projected, with the time of the standings.
73. Go through the leagues, upright and sideways. Sideways a league is one tree, and NCAA Men's BB is one region at a time.
    Turn the phone while it is open: it stays on the same league.
74. Turn on airplane mode and tap Brackets for a league you have not opened yet: it says that it could not be read. Go back
    online and tap Try again.

## Troubleshooting

- **`adb devices` is empty:** another cable/port, accept the USB prompt, or *Revoke USB
  debugging authorizations* and plug in again.
- **Port 1420 in use:** stop the other `npm run dev` / `tauri dev`.
- **White screen in dev:** the phone can't reach Vite; re-run `node scripts/android.mjs reverse`
  (USB) or use the Wi-Fi configuration.
- **Small tiles freeze while muted:** the Android WebView may pause muted video it considers
  off-screen; report it with logcat output (device test item).
- **Release install fails with a signature error:** uninstall the old build first (different
  signing key).
