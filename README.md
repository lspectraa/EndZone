# EndZone

A local, ad-free **whiparound multiview for the sports you follow**, for Windows, macOS, Linux and Android.

You bring your own streams. EndZone plays up to eight of them at once on a computer and up to four on a phone. A
deterministic **director** picks the game to feature, makes it the big one, moves the sound to it and says why. When
a game goes to a commercial, its tile mutes until play is back. There is no account and no server, and EndZone has no
telemetry of its own. On Android, a Google library that reads the score sends Google usage metrics
([details](#privacy-and-what-stays-local)).

![EndZone's Multiview in demo mode: two games, two headline tiles, the side panel and the control bar](docs/screenshots/multiview-fillers-1440x900.png)

> **Placeholder data.** The picture is demo mode in an earlier build. Its schools, scores and headlines are made up.

**Contents:** [Features](#features) · [Platforms](#platforms) · [Install](#install) ·
[First steps](#first-steps) · [Sources and add-ons](#sources-and-add-ons) ·
[Keyboard and controller](#keyboard-and-controller) · [Privacy](#privacy-and-what-stays-local) ·
[Build from source](#build-from-source) · [Android](#android) · [Releases](#versioning-and-releases) · [Docs](#docs)

## Features

### Live: the day's games

- **One board for every sport:** NCAA Football, NFL, NCAA Men's Basketball, NBA, NHL, MLB, the Premier League, and
  UFC and PFL cards. Pick favorite sports and only those are polled.
- **The top game leads**, before it starts too. A ranking across sports weighs how close and late a game is, what
  is at stake and your teams ([ADR-017](docs/adrs/017-top-game-ranking.md)).
- **Recommended today** lists the best games for each part of the day. Put a list on the multiview to watch it.
- **All games** filters by sport, status and conference, and groups by league or day.
- **A page for every game:** the matchup, betting line, injuries and weather before the start, then the box score,
  leaders and scoring. A part the feed doesn't have is left out.
- **Add at game start** opens a marked game's stream when it begins. A stream never opens before the scheduled start.
- **Playoff brackets** for the NFL, NBA, NHL, MLB and both NCAA sports, with series scores and live games. Tap a game for
  its page, or Watch to put it on the multiview. In the regular season the bracket is a projection from the standings
  ([ADR-021](docs/adrs/021-playoffs-for-every-sport.md)).
- **Moments** lists the day's big plays from every game. When the last game ends, a **day summary** has the biggest
  swings, the upsets and how your teams did.

### Multiview and the director

- **Layouts:** Auto, Focus, Side by side, 1 + 3, Quad, 1 + 5, Six, 1 + 7 and Eight on the desktop. Spare tiles show
  headlines.
- **The score stays off the picture** when there is room above or below it. Otherwise it is in the picture's corner.
- **The director** gives each game a score from what is happening: a one-score finish, overtime, a scoring chance, a
  power play, a no-hit bid. Your teams count for more. A new game has to win by a margin, and an ordinary switch
  waits for play to stop ([ADR-010](docs/adr/ADR-010-featured-game-algorithm.md)).
- **Big moments cut in early.** The score feed usually runs ahead of the video, so the director can switch about 10
  seconds before a touchdown or goal reaches your stream
  ([ADR-011](docs/adr/ADR-011-big-moments-latency-watermarks.md)).
- **You are in charge.** Pin a game, pick one yourself or turn the director off.
- **Commercials mute themselves.** The picture stays under a band with the time in the break. **It's back** and
  **Not a break** correct it. On streams EndZone decodes, it also looks for the scorebug and the channel's logo.
- **When a game ends,** the final-score screen shows the result over the stream, the same on desktop and phone. It
  closes after a minute unless you press **Keep watching**.
- **Streams recover.** A frozen stream is reloaded, then EndZone looks for another stream of the same game among your
  sources. Only when there is none does the tile go to another game.
- **Per tile:** picture size (Fit, Fill, Stretch, Zoom, 4:3, 16:9), score sync, swap and commercial detection.
- **The screen stays on** while games play. You can turn that off.

### News and clips

- Headlines from built-in ESPN and Yahoo Sports feeds, plus any RSS or Atom feed you add. EndZone shows the headline
  and the publisher's own teaser, and opens the article in your browser.
- Highlight clips from public YouTube channels, played in YouTube's own player. No API key is needed. You can change
  both lists.

### Sport notes

- **Baseball** knows outs, runners, walk-off chances, extra innings and no-hit bids. The no-hit watch is always
  on, and a pitching change doesn't count as a break.
- **UFC and PFL:** a card is one tile with all its bouts. The director follows the bout and leaves between two. This
  was built without a live card to check it on; the first one planned is January 16, 2027. Boxing is not included.

## Platforms

| Platform | How to get it | Notes |
| --- | --- | --- |
| Windows | `.msi` from Releases | Uses WebView2. Updates itself |
| macOS (Apple Silicon, Intel) | `.dmg` from Releases | Ad-hoc signed, not notarized. Updates itself |
| Linux | Build from source | No release build and no auto updater yet |
| Steam Deck | Build the Flatpak ([guide](docs/STEAM_DECK.md)) | Controller support; not yet checked on a real Deck |
| Android 7.0 or newer (arm64) | `.apk` from Releases, from 0.4.0 on | Phone UI, up to four games. Updates from inside the app |

The phone app has the same engine with its own screens: Live, Multiview and News, upright and sideways, with
background audio and picture-in-picture (Android 8.0 or newer). Provider windows and MPEG-TS streams don't play on it. The
[device checklist](docs/android.md) lists what still has to be checked on a real phone.

## Install

1. Open the [latest release](https://github.com/lspectraa/EndZone/releases/latest).
2. Download the installer: the **`.msi`** for Windows, the **`.dmg`** for macOS (`aarch64` for Apple Silicon, `x64`
   for Intel), or the **`.apk`** for Android. The `.sig`, `.app.tar.gz`, `latest.json` and `android-latest.json` files
   are for the updater.
3. Install and open **EndZone**.

### macOS: the first start

The app is not notarized, so macOS asks before it opens it. Drag **EndZone** to **Applications**, then right-click it
and choose **Open**, or use **System Settings → Privacy & Security → Open Anyway**.

If macOS says the app is damaged, run this in Terminal and open it again:

```sh
xattr -cr "/Applications/EndZone.app"
```

### Android: the first install

Open the `.apk` on the phone. Android asks you to allow installs from your browser or file app; allow it and go on. If you
have a test build you made yourself, uninstall it first: it has another signing key, and Android refuses to install
over it. Uninstalling deletes its sources and settings.

### Updates

On Windows, macOS and Android, EndZone checks for a newer release when it starts and shows a banner when there is one.
**Settings › Updates** checks on demand (on the phone, **Settings › About**). An update has to be signed with EndZone's
key or it isn't installed, and your sources and settings are kept. On Android, the phone asks before it installs.

## First steps

1. **Look around in demo mode.** EndZone starts with a made-up slate on a simulated clock, so everything works with no
   sources.
2. **Turn on live scores.** Choose **ESPN site API** in setup or in **Settings › Data**. It is off by default, needs no
   key and is for personal use only: the API is undocumented and subject to the provider's terms.
3. **Add your streams** in **Settings › Sources** (press `S`).
4. **Pick your sports and teams** in **Settings › Favorites**.
5. **Press Watch** on a game.

## Sources and add-ons

EndZone is **a player, not a content provider**. It ships with no streams, playlists, channel lists or add-ons, and it
doesn't suggest any. Only add sources you're authorized to use.

| You can add | What it is |
| --- | --- |
| Stream link | An HLS or other HTTP video address |
| Playlist | An M3U file, link or pasted text |
| Add-on | The manifest URL of an add-on you use. EndZone reads its catalogs and streams |
| Antenna tuner | The address of a tuner on your network, for its channel lineup |

- Paste a link or drop a file and EndZone works out what it is. Adding a source only saves it; nothing plays yet.
- EndZone matches channels and add-on streams to games by team, event and network name. You can pin a stream to a game.
- **EndZone does not play or unlock DRM-protected streams.** A protected service can only open in the provider's own
  window on the desktop, where the director uses score data alone.
- Tuner streams in raw MPEG-TS don't play in the built-in player. The mpv option in Settings is experimental and has
  no player behind it yet.

How sources are matched, checked and ranked: [ADR-014](docs/adr/ADR-014-source-manager.md).

## Keyboard and controller

Press `?` in the app for this list. Shortcuts work whenever a text field or dialog isn't in use. Tile keys act on the
focused tile.

| Keys | Action |
| --- | --- |
| Arrow keys | Move focus |
| `1`–`8` | Focus a tile |
| `Enter` or `Space` | Pin or unpin the focused tile |
| `Z` / `W` | Make the tile main / swap its game |
| `G` / `L` | Next layout / watch a recommended list |
| `D` | Director on or off |
| `B` / `N` / `K` | It's back / Not a break / Keep watching a final |
| `M` | Mute or unmute all streams |
| `−` / `+` | Volume |
| `V` | Hear this tile, when the director is off |
| `,` / `.` | Score sync 0.5 s earlier / later |
| `R` | Retry a tile that won't play |
| `H` | Collapse or expand the control bar |
| `Q` / `C` / `P` / `F` | Quality / captions / pop out / game fullscreen |
| `S` / `J` / `/` | Sources / News / search games on Live |
| `Shift+F10` or the Menu key | The menu of a card or tile |
| `Esc` | Back |

A gamepad works on every desktop screen with nothing to switch on: A selects, B goes back, LB and RB change pages, Y
is game fullscreen and Menu opens Settings. The full map is in [docs/CONTROLLER.md](docs/CONTROLLER.md).

On the phone, tap a game for the controls, double-tap to make it the main game, and hold it for its menu.

## Privacy and what stays local

- **No account, server or ads, and no telemetry of EndZone's own.** Sources, favorites and settings are kept in files on
  your device.
- **An optional video API key** is stored in the settings file as plain text, readable only by your user account on macOS and
  Linux. It is sent only to the video API and never shown in full or logged.
- **Pictures of your streams stay on the device.** Reading the score and spotting commercials happen locally.
- **On Android, the score reader is Google ML Kit.** It reads the pictures on your phone. It also sends Google usage and
  performance metrics about itself, with details of the phone and the app and an installation ID. The desktop app
  doesn't use it.
- **What EndZone connects to:**

  | What | When |
  | --- | --- |
  | Your streams, playlists, add-ons and tuners | When you add, check, search or play them |
  | ESPN's site API, and the hosts of its team logos | Only with live scores turned on |
  | News feeds and their pictures, YouTube for clips | For the feeds and channels that are on; each can be turned off |
  | GitHub | To check for and download updates |
  | Google, from ML Kit (Android only) | For the score reader's usage and performance metrics, as above |

  These services see your IP address, as with any website.

- **Demo mode's games need no network.** News feeds that are on are still read.
- Logos and news pictures are downloaded once and kept in a local cache.
- On Android the app's data is left out of cloud backups and device transfers.

Details and the threat model: [docs/SECURITY.md](docs/SECURITY.md).

## Build from source

You need **Node 24** and **Rust 1.90 or newer**, plus:

- **Windows:** WebView2, which comes with Windows 11.
- **macOS:** the Xcode Command Line Tools (`xcode-select --install`).
- **Linux:** the development packages of webkit2gtk-4.1, libsoup3, gtk3 and libudev.

```sh
npm ci
npm run check:env        # are Node, npm and Rust there?
npm run tauri dev        # the desktop app
npm run dev              # only the UI, in a browser, with demo data
```

In the browser, add `?mobile=1` to the address for the phone UI.

An unbundled app, which needs no signing key:

```sh
npm run tauri build -- --debug --no-bundle
```

Installers also write signed updater files, so `npm run tauri build` needs an updater signing key. See
[docs/RELEASING.md](docs/RELEASING.md).

### Checks

```sh
npm run lint && npx tsc --noEmit && npx vitest run && npm run build
cargo fmt --all -- --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
npm run clippy:android   # the Android-only Rust code; needs the NDK
```

The replay harness scores the director and the commercial detection on a recorded or made-up slate:

```sh
cargo run -p endzone-core --bin replay -- --out replay-out
```

## Android

You need JDK 17, the Android SDK and NDK r27c. With the phone connected over USB and USB debugging on:

```sh
npm run android:doctor         # is everything installed?
npm run android:init           # once: adds the Rust target
npm run android:dev            # run on the phone with live reload
npm run android:build:debug    # a debug APK
npm run android:install        # put it on the phone
```

Setup, Wi-Fi debugging, release signing and the device checklist are in [docs/android.md](docs/android.md).

## Versioning and releases

`package.json` holds the version. After changing it, run `npm run sync:version` to copy it to the Cargo, Tauri and lock
files; `node scripts/sync-version.mjs --check` reports a mismatch.

Pushing a `v*` tag builds the Windows and macOS installers and the signed Android APK into a **draft** release, which a
person publishes. Signing keys and every step: [docs/RELEASING.md](docs/RELEASING.md).

## How it is built

- `crates/endzone-core`: the engine in plain Rust, with no UI or network code: scores, director, commercial
  detection, sources, news and ranking.
- `src-tauri`: the Tauri 2 shell, with fetching, storage, updates and the Android project.
- `src`: the React 19 and TypeScript UI. `src/mobile` is the phone's.

## Docs

- [Architecture](docs/ARCHITECTURE.md) and decision records ([001–016](docs/adr/README.md), [017 on](docs/adrs/README.md))
- [Android](docs/android.md) · [Steam Deck](docs/STEAM_DECK.md) · [Controller](docs/CONTROLLER.md)
- [Scores](docs/ESPN_DATA.md) · [News feeds](docs/NEWS_FEEDS.md) · [Security](docs/SECURITY.md) ·
  [Performance](docs/PERFORMANCE.md)
- [Releasing](docs/RELEASING.md) · [Changelog](CHANGELOG.md) · [Open questions](docs/OPEN_QUESTIONS.md)
- [Rules for contributors and agents](AGENTS.md)

## License

[GPL-3.0](LICENSE). The bundled fonts keep their own licences, in [`src/assets/fonts`](src/assets/fonts).
