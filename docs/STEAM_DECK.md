# Steam Deck (ez-002)

EndZone runs on a Steam Deck as a native Linux app in a Flatpak, added to Steam as a non-Steam game.
There is no separate TV mode: the app looks the same on a Deck as on a desktop, and the controller
works everywhere without turning anything on. In Game Mode the window starts (and stays)
fullscreen, and tiles nobody sees pause to save the battery. The controller map is in
[CONTROLLER.md](CONTROLLER.md).

Items marked **[Unverified]** have not been tried on a real Deck yet. The checklist at the end lists
them.

## Game Mode detection

The shell reads three environment variables at startup (`endzone-core/src/display.rs`,
`detect_game_mode`). Steam sets them, and they still reach the app inside the Flatpak sandbox.
No files are read: the sandbox hides `/etc/os-release`.

| Variable | Means | Counts as Game Mode? |
|---|---|---|
| `XDG_CURRENT_DESKTOP` contains `gamescope` | SteamOS Game Mode (gamescope session) | Yes |
| `SteamGamepadUI=1` | Started from Steam's gamepad UI (Game Mode or Big Picture) | Yes |
| `SteamOS=1` | A SteamOS machine | No, on its own: Desktop Mode sets it too. Shown in Settings only |

The frontend asks for the result with the `get_display_mode` command (desktop only; see
[SECURITY.md](SECURITY.md)).

## Startup and fullscreen

App fullscreen and game fullscreen are linked.

- **App fullscreen** is the OS window. It hides the window frame (the title bar and other OS
  chrome). The app's own top bar, rail and dock stay. In Game Mode the main window goes fullscreen
  at startup (`display::fullscreen_at_start`). gamescope gives windows no frame, so an app that
  doesn't fullscreen itself renders small with no way to fix it. `--fullscreen` on the command
  line does the same anywhere: a Steam launch option when Game Mode isn't detected, or a
  TV-connected desktop. The page reads that state from `window_mode` (`op: frame`) when it mounts,
  because the startup event can fire before the page is listening, and follows later changes on
  `window-fullscreen`. In Game Mode it stays on.
- **Game fullscreen** is the multiview layout (Y, F on the Multiview, the Dock's Fullscreen
  button). It hides the app chrome and the grid fills the window, and it fullscreens the app
  window with it. It does not treat a window that is already fullscreen as its own session.
  Turning it off, or leaving the Multiview, puts the chrome back and restores a window this
  session fullscreened. In Game Mode the window is already app-fullscreen, so the grid fills the
  screen and the controls do not leave that window. That is the whole policy: a Game Mode or
  `--fullscreen` window cannot be cleared by the multiview controls.
- B / Esc leaves game fullscreen before unpinning. The OS window stays fullscreen in Game Mode.
- Whether a Tauri window's fullscreen works under gamescope is **[Unverified]**. Startup
  (`display::fullscreen_at_start`) asks the window to go fullscreen, and so does the multiview
  layout when the window is not already fullscreen. If startup fullscreen doesn't fill the
  screen, gamescope's own force-fullscreen toggle is the last resort (gamescope issue 1081). It
  has broken other apps, so it is not a default.

## Multiview on the Deck

- **No tile cap.** Every layout is offered, as on the desktop. At 1280×800 a 2×2 grid gives each
  game about 640×400, which is as much as a 7-inch screen can usefully show. If playback stutters,
  pick a layout with fewer tiles. How many streams the Deck's APU decodes well is **[Unverified]**.
- **Paused tiles.** In Game Mode, a tile past the layout stops its stream. While EndZone is hidden
  (`document.visibilitychange`: the Steam menu, another app, the screen off), every tile except the
  one you hear stops too. Only streams the app decodes itself (HLS URLs, tuners in the built-in
  player) stop. Provider windows and mpv are left alone. Outside Game Mode nothing changes.
- **Reconnect.** After a suspend (the wall clock jumps more than 15 s past the 5 s check), after more
  than 30 s hidden, or when the network comes back (`online`), EndZone rebuilds each decoded stream
  in Game Mode, which brings it back to the live edge (`src/lib/usePlaybackLife.ts`, `src/lib/deck.ts`). How a
  non-Steam Flatpak is suspended and resumed is **[Unverified]**.

**The screen stays on** while a stream plays on Multiview (ez-055; Settings › Breaks & display). In Desktop Mode the
Flatpak asks through the desktop portal, which needs no extra permission in the manifest. Whether Game Mode
answers that request is **[Unverified]**; if it doesn't, Steam's own display timeout applies.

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
| `--device=input` | `/dev/input` only, so the shell's controller reader (gilrs, evdev) and WebKitGTK's gamepad backend can see the controller. Inside a Flatpak gilrs watches `/dev/input` itself instead of asking udev. Whether that is enough with Steam Input off (the Deck's own HID backend may want `hidraw`, i.e. `--device=all`) is **[Unverified]** |

Notes:

- The Flatpak ID is `app.endzone.EndZone`. The Tauri identifier stays `app.endzone.desktop`, which
  the shell uses for its config folder. A Flatpak ID ending in `.desktop` would need a desktop file
  called `app.endzone.desktop.desktop`, and Flathub's linter is reported to reject IDs ending in
  `.desktop` **[Unverified]**. Inside the sandbox, settings live in
  `~/.var/app/app.endzone.EndZone/config/app.endzone.desktop/`, so a Flatpak install doesn't share
  settings (the video API key, sources) with a non-Flatpak build on the same machine.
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

Either kind of layout works:

- **Gamepad layouts** (Steam's default "Gamepad" template). Steam gives the app a virtual Xbox pad,
  which the shell reads natively, so every button in [CONTROLLER.md](CONTROLLER.md) works whether
  or not WebKitGTK's Gamepad API sees it. That the shell's reader sees Steam's virtual pad inside
  the Flatpak is **[Unverified]** on a Deck.
- **Keyboard layouts.** A layout that sends keys works as well, since the arrows always move focus:
  D-pad and left stick → arrow keys, A → Enter, B → Escape, X → M (mute all), Y → F (game fullscreen:
  hides the app chrome; the OS window stays as it is),
  LT / RT → − / + (volume), View → Shift+F10 (tile menu). Pages and Settings are then reached with
  the D-pad: the screen tabs and the gear.

If a press acts twice (Steam sends a key while the webview also sees the pad), EndZone drops the
echo. If it still happens, switch to one kind of layout. Don't bind anything to the Steam or QAM
(…) buttons: Steam keeps them, and EndZone doesn't read them.

**Typing:** press A on a field, then **Steam + X** for the on-screen keyboard. The legend says so
in Game Mode. Whether the keyboard opens by itself on focus is **[Unverified]**.

## Known limits

- The page isn't zoomed on a Deck: it uses the desktop sizes at 1280×800, the smallest size the
  layout audit checks.
- The shell's controller reader in the Flatpak, the on-screen keyboard, fullscreen under gamescope,
  codecs in the Flatpak and suspend/resume are untested on hardware (below).
- EndZone doesn't stop the screen from dimming during long viewing. Whether WebKitGTK inhibits it
  during playback is **[Unverified]**.
- Provider windows (protected services) open as separate windows. How gamescope shows a second window
  is **[Unverified]**.

## Device checklist (needs a real Deck)

- [ ] The Flatpak starts in Game Mode without a white window; if it shows one, check
  `WEBKIT_DISABLE_COMPOSITING_MODE=1` and its effect on playback with 2–4 streams.
- [ ] Game Mode is detected inside the Flatpak (the window starts fullscreen without `--fullscreen`).
- [ ] App fullscreen fills the screen under gamescope at startup. Y / F hide the app chrome
  (game fullscreen) and do not leave that window fullscreen. On a windowed desktop they fullscreen
  the window too. `--fullscreen` works as a launch option.
- [ ] The shell's reader sees the Deck with the Gamepad template (LB / RB switch pages, Menu opens
  Settings, the left stick moves), and with Steam Input off (`--device=input` enough, or
  `--device=all` needed). Whether `navigator.getGamepads()` sees it too no longer matters.
- [ ] With a keyboard layout, the D-pad, A and B move, select and go back. A press never acts twice.
- [ ] The button legend shows with either layout, and holding A on a Live game or channel card opens
  its menu (pin, favorite, select). The D-pad never stops on a pin, star or the score ticker; A
  ticks a Select box.
- [ ] The D-pad moves past the volume slider until A; then left / right change it and A or B stops
  (the ring turns amber). X mutes everything, and Y from Live opens the Multiview in game
  fullscreen (the window stays fullscreen in Game Mode).
- [ ] With a game selected on Live, LT adds it to the multiview and RT clears the picks; the D-pad
  never lands on the picks bar or the score ticker. The ring follows each button's slant with both
  layouts (the keyboard layout too), in the menus and in Settings.
- [ ] The Steam keyboard opens on field focus, or with Steam + X.
- [ ] H.264/AAC HLS plays in the Flatpak (`codecs-extra`). Decode load with 1, 2, 3 and 4 streams,
  hardware vs software decode, and how many tiles the Deck plays smoothly.
- [ ] VA-API picture corruption (SteamOS issue 3056); if seen, retry with software decode.
- [ ] Suspend with the power button and resume: streams come back on the live edge.
- [ ] Text at the desktop size is readable at arm's length on the 7-inch screen.
- [ ] Glyphs: the Deck shows A/B/X/Y; a PlayStation pad over Bluetooth shows ✕○□△.
