# EndZone

A local, ad-free **whiparound multiview for the sports you follow** on the desktop.

You add your own streams. EndZone shows up to 8 of them at once in eight 16:9 layouts, and a deterministic **director**
picks the featured game, enlarges it, moves the audio to it and tells you *why we're here*
("Live — CWT two-minute drill"). When a game goes to a commercial
break, its tile mutes and a lower-third band with a "back in ~2:08" countdown runs over the still-visible
picture, and the director never features it. A final waits for you: keep watching, swap in a live game or
remove the tile.
Around the stage: a score ticker with win-probability bars, a news rail (headlines, link-out), a
highlight clip strip (embedded player, link-out), and a source manager in Settings (playlists, add-ons,
stream links, an antenna tuner; ranked, checked by hand, adding only saves).

![EndZone demo mode, Control Room theme: featured red-zone game with caption, score ticker, director leverage list, news and highlights](docs/screenshots/endzone-demo-control-room.png)

> **Placeholder data.** Every school, score, headline and clip in this repo, its screenshots and
> its demo mode is fictional.

## How the director picks

Every second the director gives each game a **feature score** and features the best one
(ADR-010). The score starts from what is happening: a sudden-death decider, a one-score game in
the final two minutes, a late high-leverage spot, overtime, a scoring chance, a no-hit bid, a
close and late game. Playoff stakes multiply it, your favourite teams and sports add to it, and
a highlight or replay counts for a bit more than half of live play. Garbage time drops a game
to a tenth, and it stays there until the margin comes back. A new game has to beat the featured
one by a clear margin, so the stage doesn't flicker.

**Big moments cut in (ADR-011).** When a touchdown, field goal, interception, fumble, goal, home run or lead-changing
basket happens in another game, the director cuts to it, timed so the cut lands about 10 s
before the play reaches that stream (the score feed usually runs ahead of the video). It then
holds that game for a while (15 s by default, longer while the stream shows the replay). Two
scores at once give one cut, not two, and a pin, director off or your own pick always win.

**Replays are recognised.** On a stream EndZone decodes itself, the picture is read for a
REPLAY, HIGHLIGHT or LIVE tag and for the broadcaster's corner mark (learned while the scorebug
is up). A replay is scored as a highlight, a short one doesn't move the feature, and a tagged
replay isn't mistaken for a commercial.

The Director rail shows every game's score and why. Settings → Director sets the margin, the
stickiness, the highlight discount, the watermark confidence and the lookahead; Settings →
Timing sets how often streams are checked for commercials, how often the score feed is polled
(scoreboard and play-by-play), the big-moment hold and a default stream delay.

## The no-sources stance

EndZone is **a player, not a content provider.**

- It ships with **no** stream lists, add-ons, catalogs, playlists or scrapers. The sources list is
  empty on first run, with the notice *"Only add sources you're authorized to use."*
- You can add: an **HLS stream URL**, an **add-on manifest URL** you paste (a direct URL, video
  embed, or external link is what plays; a result the player cannot open is skipped), or a
  **local tuner** lineup (antenna tuner / M3U).
- EndZone **never plays or bypasses DRM**. Protected services open as **provider windows**; the
  director only uses score data for them.

## Demo mode

Until you add a stream or turn on a data adapter, EndZone runs a fully animated **demo**: a fictional Saturday slate
replayed on a simulated clock with canvas-drawn field graphics. The director, break detection,
ticker, captions, news and clips all run with no network.

## Data

- **ESPN site API (opt-in, off by default, personal use only):** undocumented and subject to the
  provider's terms of use. It is the only live score source and needs no key. With no favorite
  sports it polls every supported board (NCAA Football, NFL, NCAA Men's Basketball, NBA, NHL,
  MLB, the Premier League, UFC and PFL). Pick sports in Settings → Favorites and it polls only those.
  Each scoreboard is one call for all its games, and play-by-play is fetched only for
  high-leverage games, on the intervals you set.
- **Demo:** a fictional slate, until you turn ESPN on.

The CollegeFootballData adapter was removed (ez-008). A settings file that still picks it opens
in the demo, and its old key is dropped from the file on the next save.

### Baseball (scoreboard-only)

MLB is a built-in board. With no favorite sports it is polled with the other supported boards.
Favorite MLB (in first-run setup or Settings → Favorites) and only the sports you pick are
polled. Settings → Data → **Extra scoreboards** can replace that board: sport **MLB**, path
written as `sport/league`. The path is relative to the adapter's base URL, and only letters,
digits, `/`, `-` and `_` are allowed. The app adds `/scoreboard` and the date. The setting is
stored as `espnSportPaths: [{ "sport": "baseball", "path": "…" }]`. Baseball games join the
slate under **MLB**.

Baseball reads the scoreboard only: inning and half, outs, count, runners, pitcher, hits and
errors, delays and postponements, and doubleheader game numbers. The director scores walk-off
chances, high-leverage spots (the leverage index, approximated from the base/out state), the
tying run up late, extra innings, close-and-late spots and no-hit and perfect-game bids, and a
big win-probability swing adds a bonus. Half-inning ends and mid-inning pitching changes are commercial
breaks. Mound visits stay live, a review is held on screen without muting, and a weather delay
mutes the tile under a lower-third band until play resumes. Two toggles under Settings → Baseball:

- **No-hit watch** (on by default)
- **Pitching changes are breaks** (on by default)

### MMA (scoreboard-only)

UFC and PFL are one sport with two built-in boards. With no favorite sports they are polled with the others.
If you have picked your sports, tick **UFC and PFL** in Settings → Favorites.

A card is one entry on Live, one tile and one stream, with all its bouts. Where a game has its score, a card has
the round, the clock and the two in the cage. Its page lists the bouts under Main card, Prelims and Early
prelims, with records and results, and every fighter has a star. The stream opens when the card starts.

The director scores the bout that is on. A later round counts for more, rounds 4 and 5 most of all, and so do
the main event, a title fight and a knockdown. Between two bouts the card is in an intermission: the director
leaves it, and comes back when the next bout's first round starts.

This was built from cards that were over or still to come. The first live card to check it on is the UFC's of
January 16, 2027. Boxing is not included, because no structured feed was found for it.

## Install

1. Open the latest [GitHub Release](https://github.com/lspectraa/EndZone/releases/latest).
2. Download the installer for your computer: Windows **`.msi`**, or macOS **`.dmg`** (`aarch64` for Apple Silicon,
   `x64` for Intel). Not the `.sig`, `.app.tar.gz` or `latest.json` files; those are for the updater. Releases do
   not include an Android APK yet.
3. Install and launch **EndZone**.
4. EndZone ships with no sources: add your own in Settings › Sources (the Sources button or `S`).

### macOS install

Release DMGs are **ad-hoc signed** (`codesign -s -`) and are **not notarized**. Apple Silicon requires a signature on
the app bundle; without one, macOS reports the app as damaged. Ad-hoc signing usually replaces that with the normal
unidentified-developer prompt:

1. Open the DMG and drag **EndZone** to **Applications**.
2. Right-click the app and choose **Open**, or go to **System Settings → Privacy & Security → Open Anyway**.

macOS: If the app says it's damaged or won't open after installing from the DMG, Gatekeeper is blocking the download
because the build isn't notarized. Open Terminal and run `xattr -cr "/Applications/EndZone.app"`, then open EndZone
again.

### Updates

Installed copies check for a newer release once, about 1.5 s after they start, and show an **Update available**
banner when there is one. **Settings → Updates → Check for updates** checks on demand.

- **Desktop** (Tauri updater plugin + the release's `latest.json`): **Install and restart** downloads the installer,
  verifies its signature and restarts into the new version. Your sources and settings are kept.
- **Android** (a published release's `android-latest.json`, which the release workflow does not upload yet):
  **Download and install** downloads the APK, checks its SHA-256 and opens the system installer. Android asks once
  to allow installs from EndZone.

The check is a plain request to github.com; nothing about you or your sources is sent. How releases are built and
signed: [docs/RELEASING.md](docs/RELEASING.md).

## Run it

Prerequisites: Rust stable and Node 24.

System dependencies:

- **macOS:** Xcode Command Line Tools (`xcode-select --install`). EndZone uses WKWebView,
  which ships with the OS. Scorebug text is read with the Vision framework.
- **Linux:** webkit2gtk-4.1, libsoup3, gtk3 and libudev (`libudev-dev` to build; the shell reads
  controllers with it). Scorebug text uses the built-in reader.
- **Windows:** WebView2, included with Windows 11. Scorebug text is read with
  `Windows.Media.Ocr`.
- **Android:** Android SDK, NDK r27c and JDK 17 on the build machine
  ([docs/android.md](docs/android.md)). Scorebug text is read with ML Kit (bundled model).

```sh
npm install
npm run tauri dev          # desktop app (demo mode by default)
npm run dev                # UI only, in a browser, with the in-browser demo driver
```

Android (phone UI, four tiles, background audio and picture-in-picture): see
[docs/android.md](docs/android.md). With the SDK, NDK and JDK 17 installed and the phone on USB:

```sh
npm run android:dev            # run on the phone with live reload
npm run android:build:debug    # arm64 debug APK; npm run android:install puts it on the phone
```

Checks:

```sh
cargo fmt --all -- --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
npm run lint && npx tsc --noEmit && npx vitest run && npm run build
npm run clippy:android     # Android-only Rust code (needs the NDK and the aarch64-linux-android target)
```

Replay / eval harness (scores the director and break detector against a recorded slate):

```sh
cargo run -p endzone-core --bin replay -- --out replay-out
```

The harness replays a synthetic slate, or a fixture JSON you pass with `--fixture`.

Headless smoke test of the desktop shell (Linux, needs Xvfb; ffmpeg for the optional frame grab):

```sh
npm run build && cargo build -p endzone --features tauri/custom-protocol
scripts/smoke-xvfb.sh target/debug/endzone shot.png
```

## Versioning and releases

### Versioning

**Single source of truth:** `package.json` → `"version"`. Bump that field, then run `npm run sync:version` (it also
runs on every Tauri build). It updates the root `Cargo.toml`, `src-tauri/tauri.conf.json`, `Cargo.lock` and
`package-lock.json`; `node scripts/sync-version.mjs --check` only reports drift.

```sh
npm run sync:version       # copy package.json's version everywhere
npm run check:env          # prerequisite check (Node 24, npm, Rust; winget on Windows, Xcode CLT on macOS)
npm run check:deps         # Tauri crate/npm versions, duplicate crates, cargo audit, npm audit
```

### Release builds (local)

Bundled builds also write signed updater artifacts, so they need your private signing key (see
[docs/RELEASING.md](docs/RELEASING.md), Signing keys):

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content "$env:USERPROFILE\.tauri\endzone.key" -Raw).Trim()
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
npm run tauri build
```

```sh
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/endzone.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build
```

`cargo build -p endzone` and `npm run tauri build -- --debug --no-bundle` don't need the key.

CI publishes draft desktop releases via `.github/workflows/publish.yml` when you push a `v*` tag or run the
workflow manually (Windows MSI, macOS DMG for arm64 and x64) and uploads the updater `latest.json`. The Android
job is in that workflow and skipped (`if: false`), so a release does not build an APK or upload
`android-latest.json`. A person publishes the draft.

Desktop updater signatures use `TAURI_SIGNING_PRIVATE_KEY`. The Android keystore secrets stay unused until
`publish-android` is turned on. After that, a tag push requires them (the job fails without them) and a manual
`workflow_dispatch` run without them falls back to a debug-signed APK for sideload testing:

| Secret | Purpose |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Updater signing key (desktop); no password secret |
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded `.jks` / `.keystore` |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEYSTORE_PASSWORD` | Store + key password (same value in CI) |

## Keyboard

Arrows move focus · `1`–`8` focus a tile · `Enter`/`Space` pin or unpin · `Esc` back · `−`/`+` volume · `B` it's back ·
`N` not a break · `D` director on/off · `A` audio follows · `S` Settings › Sources

A gamepad or a Steam Deck drives every screen too, with nothing to switch on (D-pad or left stick
moves, A selects, B goes back, LB/RB switch pages, Menu opens Settings, View the side panel):
[docs/CONTROLLER.md](docs/CONTROLLER.md). Steam Deck setup: [docs/STEAM_DECK.md](docs/STEAM_DECK.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md) and [ADRs](docs/adr/) (the director: ADR-010, amended by ADR-011)
- [Android](docs/android.md) (ADR-012)
- [Releasing and the auto updater](docs/RELEASING.md) (ADR-013)
- [Controller and keyboard navigation](docs/CONTROLLER.md) and [Steam Deck](docs/STEAM_DECK.md) (ez-002)
- [Open questions](docs/OPEN_QUESTIONS.md) (Q1 answered: Control Room)
- [Sample replay report](docs/replay/sample-report.md)
- [Changelog](CHANGELOG.md) and [manual PR checklist](PR_NOTES.md)
- [Project rules for contributors and agents](AGENTS.md)
