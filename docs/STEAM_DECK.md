# Steam Deck and TV mode (ez-002)

EndZone runs on a Steam Deck as a native Linux app in a Flatpak, added to Steam as a non-Steam game.
In Game Mode it turns on **TV mode**: larger text, a focus ring that always shows, a button legend,
fullscreen at startup, and a cap on how many tiles play at once. The controller map is in
[CONTROLLER.md](CONTROLLER.md).

Items marked **[Unverified]** have not been tried on a real Deck yet. The checklist at the end lists
them.

## Game Mode detection

The shell reads three environment variables at startup (`endzone-core/src/display.rs`,
`detect_game_mode`). Steam sets them, and they still reach the app inside the Flatpak sandbox.
No files are read: the sandbox hides `/etc/os-release`.

| Variable | Means | Turns TV mode on (Auto)? |
|---|---|---|
| `XDG_CURRENT_DESKTOP` contains `gamescope` | SteamOS Game Mode (gamescope session) | Yes |
| `SteamGamepadUI=1` | Started from Steam's gamepad UI (Game Mode or Big Picture) | Yes |
| `SteamOS=1` | A SteamOS machine | No, on its own: Desktop Mode sets it too. Shown in Settings only |

The frontend asks for the result with the `get_display_mode` command (desktop only; see
[SECURITY.md](SECURITY.md)). Settings › Controller & TV shows which variables matched.

## Settings › Controller & TV

The section is on the desktop app only.

- **TV mode:** Auto (on when Game Mode is detected), On, or Off.
- **Text size:** Auto, Standard 100 %, Large 110 % or Larger 120 %. The size is the webview's zoom
  (the shell's `set_zoom`), so text, targets and spacing all grow together. Auto is Large in TV mode
  and Standard otherwise. At 110 % the 14 px body text is 15.4 px and the smallest 11 px
  labels are 12.1 px. At 120 % they are 16.8 px and 13.2 px. Valve's floor is 9 px and its
  recommendation is 12 px at 1280×800.
- **Tiles that play in TV mode:** 1, 4 (default), 6 or 8. See below.

## Startup and fullscreen

- In TV mode the main window goes fullscreen at startup (`display::fullscreen_at_start`). gamescope
  gives windows no frame, so an app that doesn't fullscreen itself renders small with no way to fix
  it.
- `--fullscreen` on the command line starts fullscreen whatever the mode. Use it as a Steam launch
  option if Game Mode isn't detected, or on a TV-connected desktop.
- Y and F toggle multiview fullscreen. The page calls `window_mode`: the shell reads the frame,
  enters or leaves OS fullscreen, and restores the previous frame. Chrome hides and the games fill
  the screen. In TV mode, Y does not leave fullscreen.
- B / Esc leaves that fullscreen before unpinning, except in TV mode, where the window stays
  fullscreen.
- Whether a Tauri window's fullscreen works under gamescope is **[Unverified]**. Startup
  (`display::fullscreen_at_start`) and `window_mode` both ask the window to go fullscreen. If that
  doesn't fill the screen, gamescope's own force-fullscreen toggle is the last resort (gamescope
  issue 1081). It has broken other apps, so it is not a default.

## Multiview on the Deck

- **Tile cap, default 4.** At 1280×800 a 2×2 grid gives each game about 640×400, which is as much
  as a 7-inch screen can usefully show. Four is also as many video decoders as we are willing to ask
  of the Deck's APU before measuring it **[Unverified]**. Layouts with more tiles are hidden from the
  layout menu and skipped by G. A saved larger layout keeps its shape with fewer tiles (Eight →
  Quad, 1 + 7 → 1 + 3). Set the cap to 1 if playback stutters.
- **Paused tiles.** In TV mode, a tile past the layout stops its stream. While EndZone is hidden
  (`document.visibilitychange`: the Steam menu, another app, the screen off), every tile except the
  one you hear stops too. Only streams the app decodes itself (HLS URLs, tuners in the built-in
  player) stop. Provider windows and mpv are left alone. Off TV mode nothing changes.
- **Reconnect.** After a suspend (the wall clock jumps more than 15 s past the 5 s check), after more
  than 30 s hidden, or when the network comes back (`online`), TV mode rebuilds each decoded stream,
  which brings it back to the live edge (`src/lib/usePlaybackLife.ts`, `src/lib/tvMode.ts`). How a
  non-Steam Flatpak is suspended and resumed is **[Unverified]**.

WebKitGTK 2.54 already stops the pipelines of muted, invisible videos. The pause above doesn't
depend on that.

## Package: Flatpak (native Linux build)

The Deck package is a Flatpak built from the Linux `.deb`, as in Tauri's Flatpak guide
(<https://v2.tauri.app/distribute/flatpak/>). The manifest is
[`packaging/flatpak/app.endzone.EndZone.yml`](../packaging/flatpak/app.endzone.EndZone.yml). The
`org.gnome.Platform` runtime provides WebKitGTK and GStreamer, which SteamOS doesn't ship in a form an
app can rely on.

Don't use:

- **The Windows build under Proton.** WebView2 is missing there, and Gamepad API reports from Proton
  are poor.
- **The stock AppImage.** On SteamOS its bundled EGL/Mesa clash with the host and give a white window
  (`EGL_BAD_PARAMETER`), and no environment variable fixes that. Tauri's "portable AppImage" may fix
  it later; its status is **[Unverified]**.

Build on a Linux machine with Flatpak and flatpak-builder (not done in this repo's CI):

```sh
# 1. The native Linux bundle (Ubuntu 22.04 / Debian 12 or newer, x86_64 like the Deck)
npm ci
npm run tauri build -- --bundles deb

# 2. Put the .deb next to the manifest under a fixed name (git-ignored)
cp target/release/bundle/deb/EndZone_*_amd64.deb packaging/flatpak/endzone.deb

# 3. Build and export a single-file bundle
cd packaging/flatpak
flatpak install --user flathub org.gnome.Platform//49 org.gnome.Sdk//49
flatpak-builder --user --force-clean --repo=repo build-dir app.endzone.EndZone.yml
flatpak build-bundle repo endzone.flatpak app.endzone.EndZone

# 4. On the Deck (Desktop Mode)
flatpak install --user ./endzone.flatpak
```

Permissions (`finish-args`): Tauri's own example uses Wayland with X11 fallback, `dri` and `ipc`.
EndZone adds three:

| Permission | Why |
|---|---|
| `--share=network` | Scores, news, streams |
| `--socket=pulseaudio` | Sound |
| `--device=input` | `/dev/input` only, so WebKitGTK's gamepad backend can see the controller. Whether that is enough for the Deck's own HID backend (it may want `hidraw`, i.e. `--device=all`) is **[Unverified]** |

Notes:

- The Flatpak ID is `app.endzone.EndZone`. The Tauri identifier stays `app.endzone.desktop`, which
  the shell uses for its config folder. A Flatpak ID ending in `.desktop` would need a desktop file
  called `app.endzone.desktop.desktop`, and Flathub's linter is reported to reject IDs ending in
  `.desktop` **[Unverified]**. Inside the sandbox, settings live in
  `~/.var/app/app.endzone.EndZone/config/app.endzone.desktop/`, so a Flatpak install doesn't share
  settings (the CFBD key, sources) with a non-Flatpak build on the same machine.
- H.264/AAC (HLS) playback needs the runtime's codecs. Freedesktop SDK 25.08 (under GNOME 49) moved
  them to the `codecs-extra` extension. Whether it installs and plays HLS in WebKitGTK without
  extra steps is **[Unverified]**: test it first.
- mpv isn't in the sandbox, so tuner streams that need mpv show their "Needs mpv" note.
- The Linux app doesn't use the auto updater (RELEASING.md). Update the Flatpak by installing a new
  bundle.
- No CI job builds the Flatpak. See the PR's ".github needs" for what one would take.

## Add to Steam and launch options

1. In Desktop Mode, find EndZone in the app menu, right-click it and choose **Add to Steam**. Or, in
   Steam, use *Add a Non-Steam Game* and pick EndZone.
2. Back in Game Mode, open the shortcut's **Properties** if you need any of these launch options.
   Steam runs Flatpak shortcuts as `/usr/bin/flatpak run … app.endzone.EndZone`:

| Need | Launch options |
|---|---|
| Start fullscreen when Game Mode isn't detected | add `--fullscreen` after the app ID |
| **White or blank window in Game Mode** (opt-in only) | `WEBKIT_DISABLE_COMPOSITING_MODE=1 %command%`, or `--env=WEBKIT_DISABLE_COMPOSITING_MODE=1` before the app ID |

`WEBKIT_DISABLE_COMPOSITING_MODE=1` is the known fix for a blank Tauri window under gamescope (tauri
issue 5143). It turns off WebKit's accelerated compositing, which may cost real performance with
several videos playing. EndZone never sets it: it is a per-shortcut launch option for Decks that
show the white window. `WEBKIT_DISABLE_DMABUF_RENDERER=1` keeps more acceleration and is worth
trying first if the error is about DMA-BUF.

## Steam Input layout

EndZone reads the controller two ways, so either kind of layout works:

- **Gamepad layouts** (Steam's default "Gamepad" template). If WebKitGTK sees the pad through the
  Gamepad API, every button in [CONTROLLER.md](CONTROLLER.md) works. Whether it does in Game Mode
  depends on the WebKitGTK and libmanette versions in the runtime and on the sandbox
  **[Unverified]**.
- **Keyboard layouts.** If the D-pad does nothing with the Gamepad template, pick or make a layout
  that sends keys: D-pad and left stick → arrow keys, A → Enter, B → Escape, X → V (sound),
  Y → F (fullscreen), View → Shift+F10 (tile menu). Pages, Settings and the volume are then reached
  with the D-pad: the screen tabs, the gear, and the volume slider.

If a press acts twice (Steam sends a key while the webview also sees the pad), EndZone drops the
echo. If it still happens, switch to one kind of layout. Don't bind anything to the Steam or QAM
(…) buttons: Steam keeps them, and EndZone doesn't read them.

**Typing:** press A on a field, then **Steam + X** for the on-screen keyboard. The legend says so
in TV mode. Whether the keyboard opens by itself on focus is **[Unverified]**.

## Known limits

- **Larger (120 %) at 1280×800** clips a few places: the 230 px recommendation cards in Settings ›
  Timing and Watermark, the Home story lane and the game numbers; the News filter row; the stage
  during a big-moment cut; and the break band in the smallest tiles. The TV default, Large (110 %),
  passes the 1280×800 layout audit.
- The Gamepad API path, the on-screen keyboard, fullscreen under gamescope, codecs in the Flatpak and
  suspend/resume are untested on hardware (below).
- EndZone doesn't stop the screen from dimming during long viewing. Whether WebKitGTK inhibits it
  during playback is **[Unverified]**.
- Provider windows (protected services) open as separate windows. How gamescope shows a second window
  is **[Unverified]**.

## Device checklist (needs a real Deck)

- [ ] The Flatpak starts in Game Mode without a white window; if it shows one, check
  `WEBKIT_DISABLE_COMPOSITING_MODE=1` and its effect on playback with 2–4 streams.
- [ ] Game Mode is detected inside the Flatpak (Settings › Controller & TV lists the variables).
- [ ] Fullscreen fills the screen under gamescope at startup, and Y / F do the same through
  multiview fullscreen; `--fullscreen` works as a launch option.
- [ ] `navigator.getGamepads()` sees the Deck with the Gamepad template, and with Steam Input off
  (`--device=input` enough, or `--device=all` needed).
- [ ] With a keyboard layout, the D-pad, A and B move, select and go back. A press never acts twice.
- [ ] The Steam keyboard opens on field focus, or with Steam + X.
- [ ] H.264/AAC HLS plays in the Flatpak (`codecs-extra`). Decode load with 1, 2, 3 and 4 streams,
  hardware vs software decode, and whether 4 is the right default cap.
- [ ] VA-API picture corruption (SteamOS issue 3056); if seen, retry with software decode.
- [ ] Suspend with the power button and resume: streams come back on the live edge.
- [ ] Text at Large (110 %) is readable at arm's length; Larger (120 %) clips only the places
  listed above.
- [ ] Glyphs: the Deck shows A/B/X/Y; a PlayStation pad over Bluetooth shows ✕○□△.
