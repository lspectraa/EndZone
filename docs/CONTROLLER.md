# Controller and keyboard navigation (ez-002)

The desktop app works with a keyboard alone, with a gamepad (Xbox, PlayStation, Nintendo or generic), or
on a Steam Deck. There is **one mode**: nothing to switch on, no zoom, the page looks the same
whichever input you use. The phone UI is unchanged. Steam Deck setup and packaging are in
[STEAM_DECK.md](STEAM_DECK.md).

## Keyboard first

Everything a controller does is done with the arrow keys, Enter and Esc as well. The arrow keys
always move focus between controls, so a Steam layout that sends keys (keyboard-style layouts,
Steam's Desktop controls: D-pad = arrows, A = Enter, B = Esc) drives the app too. The volume is on
**−** and **+** (or **=**), and on the control bar's slider.

## Where controller input comes from

A controller is read two ways, and the two are merged (`src/lib/input/useControllerInput.ts`):

1. **The desktop shell reads it natively** (`src-tauri/src/gamepad.rs`, gilrs:
   Windows.Gaming.Input on Windows, evdev on Linux and in the Flatpak, IOKit on macOS). It sends
   the `pads` event with each pad in the W3C standard layout (`endzone-core/src/gamepad.rs`).
   This is the path that matters: the webview's Gamepad API can't be relied on. WebKitGTK may not
   see a pad at all, and WebView2 can stop reporting one (the Steam overlay, some Windows builds,
   a pad that hasn't been woken).
2. **The webview's Gamepad API.** While it sees a pad, `navigator.getGamepads()` is polled once per
   animation frame.

Both feed one set of held buttons, so a press seen by both acts once. A native snapshot runs at
once, so a quick tap that starts and ends between two frames still counts. The shell sends a tap
that started and ended inside one batch as two snapshots, pressed and then released. The D-pad,
the left stick, A and B are turned into the same arrow / Enter / Esc keys, so they reach the same
handlers. The other buttons call the app directly. When a Steam layout sends a key and a pad also
reports the same press, only the first one counts. The other is dropped inside a 120 ms window
(`src/lib/input/dedupe.ts`).

## Default button map

| Xbox / Deck | PlayStation | Nintendo | Generic pad | Keyboard | Action |
|---|---|---|---|---|---|
| D-pad, left stick | D-pad, left stick | D-pad, left stick | left stick | Arrow keys | Move focus (the stick moves just like the D-pad) |
| A | ✕ | B | 1 | Enter | Select. On a multiview tile: select it and make it main (the same as a click; the keyboard's Enter pins it). On a checkbox: tick it. On a slider: start or stop adjusting it (below). On a text field: start typing |
| Hold A (½ s) | Hold ✕ | Hold B | Hold 1 | ContextMenu key, Shift+F10, right-click | On a Live game or channel card, or a multiview tile: its menu (below) |
| B | ○ | A | 2 | Esc | Back: stop adjusting a slider, close the top menu, dialog or panel, then step back (below) |
| R3 (right-stick click) | R3 | right-stick click | — | Enter (on a tile) | Pin or unpin the focused multiview tile. On a Live channel card: its pin. Elsewhere a toast says where it works |
| X | □ | Y | 3 | M | Mute or unmute every stream. One tile's sound is in its menu (View) |
| Y | △ | X | 4 | F (on the Multiview) | Game fullscreen: hides the app chrome so the multiview fills the window, and fullscreens the app window with it. From Live or News, Y opens the Multiview first (F does nothing there). Again turns both off. A window that was already fullscreen (Steam Game Mode, `--fullscreen`) stays fullscreen |
| LB / RB | L1 / R1 | L / R | — | — | Previous / next page (Live · Multiview · News), from any page; an open menu closes. In Settings: previous / next section. In first-run setup: previous / next step. Another dialog stays until B closes it |
| LT / RT | L2 / R2 | ZL / ZR | — | − / + (or =) | Volume down / up. While games are selected on the Live page: LT adds them to the multiview, RT clears them (the picks bar) |
| View | Create | − | — | ContextMenu key or Shift+F10 (on a tile) | The side panel, on every page. On a focused multiview tile: that tile's menu |
| Menu | Options | + | — | — | Open / close Settings, from every page and during setup |
| L3, right stick | L3, right stick | left-stick click, right stick | — | — | Not used |
| Guide / Steam, QAM (…) | PS | Home, Capture | — | — | **Never bound.** Steam keeps them for itself; the app doesn't read them |

**Buttons go by place, not by the letter printed on them.** The standard layout numbers the face
buttons by position (bottom, right, left, top), and gilrs names them South, East, West and North,
so the Xbox column is a position: "X" is always the left face button and "Y" the top one. On a
Nintendo pad that makes the bottom button (B) select and the right one (A) go back, the same places
as on an Xbox pad, and the legend shows the letters that pad has. Steam Input's "Use Nintendo
button layout" option swaps them by label before the app sees them.

A "generic" pad is one whose browser mapping isn't `standard`. Only its first four buttons and its
left stick are used, because only their meaning doesn't depend on the pad's layout. Pads the shell
reads are always standard: gilrs maps them first. The back grips
(L4, L5, R4, R5) and anything past button 16 are ignored. You can map them to keys in Steam Input.

Glyph names come from `Gamepad.id` (the shell adds the USB ids to a native pad's name). Sony's
vendor id `054c` or a PlayStation name shows ✕ ○ □ △ / L1 R1 / Options Create. Nintendo (`057e`, or
a Switch or Joy-Con name) shows B A Y X / L R / + −. Microsoft (`045e`), Valve (`28de`, the Deck
and Steam's virtual pad) and Xbox names show A B X Y / LB RB / Menu View. Anything else gets
numbers.

Tunables (`src/lib/input/gamepad.ts`, `DEFAULT_PAD_CONFIG`):

| Setting | Value | Why |
|---|---|---|
| Stick deadzone | 0.5 | Matches the usual guidance; a resting or worn stick doesn't drift focus |
| Trigger threshold | 0.5 | LT/RT are analog; half-way counts as a press |
| Repeat delay | 400 ms | A held direction or volume trigger starts repeating after this |
| Repeat interval | 130 ms | …then this often |
| Echo window | 120 ms | One press = one action when key and pad both arrive (`dedupe.ts`) |

Presses are ignored while another window (or Steam's overlay) has focus.

## Focus

- Focus is real DOM focus (`element.focus()`), so the keyboard, the controller and screen readers
  share one focus. There is no fake highlight.
- The ring is `--focus`, a warm floodlight white (`src/theme/tokens.css`). It reads on the dark
  plates, and next to amber and paper too, because the rings keep a dark gap. It is 3 px on
  `:focus-visible`, and 4 px and always shown while a pad is the active input (`.ez-pad` on
  `<html>`, so menus rendered outside the app get it too; `src/styles/controller.css`). Tiles draw
  it inside their edge so neighbours don't cover it.
- **The ring follows the control's shape**, not the box around it, for keyboard focus
  (`:focus-visible`) and the controller's alike. A Steam layout that sends arrow keys counts as a
  keyboard, so the two must look the same; only the width differs (`--ring-w`). Most floodlight
  controls draw their shape on another layer, so the ring goes there:
  - Skewed buttons (`.fbtn`, the control bar's `.db`, tile buttons `.tb`, the audio chips, the
    strip and side-menu buttons, Settings' chips, the top bar's Panel, Sources and gear): the
    ring is an outline on the skewed `::before`, a parallelogram. The gear, which clips itself,
    draws the same 12° shape on its `::before` while it has the ring.
  - Shapes cut with a clip-path (the page tabs, Settings' sections, the control bar's handle, the
    rows of the tile, layout, quality, swap and card menus): a contour drawn with stacked
    `drop-shadow`s, a dark gap and then the ring. A page tab shows its shard while it has the ring.
  - Controls that clip themselves (the switches, a source's switch, the Live page's mini tiles,
    Settings' preset cards and tile buttons): the ring sits inside the edge, cut to the same shape
    with an even-odd polygon. A preset card keeps its "✓ ON" badge while it has the ring.
  - The volume slider and the Settings meters ring their slanted rail; text fields light their own
    border.
- The control that takes focus is scrolled clear of sticky bars (the Live filter chips). When
  nothing focusable lies further up (or down) in its scroller, the scroller goes all the way to the
  top (or bottom), so the headings above the first control show again (`reveal` in `focusNav.ts`).
- While the Live filters are stuck to the top, Up from the content under them goes through the
  rows scrolled behind them first; the filters are next once none is left, as if they sat where
  they do at the top of the page. Going up into the fixed top bar brings the page and
  the rail back to their tops whichever way focus came, and a scroller focus leaves with nothing
  else that way goes to that edge.
- A control another scroller has scrolled out of its box is not a stop (Up from the top bar never
  dives into the rail's scrolled-away rows). Inside the scroller that holds focus it still is, so
  moving on scrolls the list.
- The next control in a direction is the nearest box past the current one's edge, weighting
  sideways distance 3× (`src/lib/input/spatial.ts`). If nothing lies wholly past the edge, any
  control whose centre lies that way counts. With nothing focused, the first press focuses the
  top-left control.
- Focus stays inside the open menu or dialog (`role="menu"`, `role="dialog"`, `aria-modal`). Hidden,
  `inert`, `aria-hidden` and zero-size controls are skipped.
- A focusable box that holds other controls is not a stop; its controls are. The Live channel grid
  is focusable so a keyboard can scroll it, and a news feed row for its Alt+↑/↓ reorder, but the
  arrows go to the cards and buttons inside. An arrow pressed on the box itself (after Tab) goes to
  its top-left control.
- **A multiview tile is one stop.** The buttons inside other tiles are skipped. A tile's actions are
  A (select it and make it main), R3 (pin / unpin) and its menu (hold A, View, or the ContextMenu
  key). The menu holds pin, mute, picture, not a
  break, it's back, keep watching, swap in a live game, find another stream, remove and Sources.
  Closing it returns focus to the tile. The tile's own buttons (picture crop, the break band's "Not a
  break") are reached from the tile only when no other tile lies that way.
- **A Live channel card is one stop too (ez-030).** A or Enter watches it, hold A opens its menu, R3 pins it,
  and the focused card says so while a controller is the input. Multiview is in the menu. Tab still
  goes to each button on the card.
- In a text field, Left/Right move the caret until it reaches the end, then leave the field. Up/Down
  leave a one-line field. A textarea keeps every arrow.
- **A slider takes A first.** To a controller a slider (the volume, the Settings meters, a tile's
  delay knob) is one more stop: the D-pad moves past it. A starts adjusting it (`data-pad-grab`:
  the ring turns amber and the legend says "Change" and "Done"), left and right then change the
  value, and A or B stops. Up, Down or anything else that moves focus off it stops too. A
  keyboard's arrows change a slider at once, as before. While a controller is connected the arrows
  count as it, so Enter starts adjusting then.
- Radio rows, tabs and selects keep the arrows along their own axis. The cross axis always leaves
  them. Menus are plain lists of buttons: the arrows move through them and stay inside.
- Enter ticks a checkbox (browsers only toggle one on Space), so A and a Steam layout's Enter tick
  the Live page's Select boxes.
- The score ticker takes no focus: nothing in it can be picked, so neither the D-pad, a click nor
  Tab lands on it. The pointer pauses it. With reduced motion an overflowing ticker wraps into a
  box that scrolls; only then can Tab reach it (a keyboard needs focus to scroll it), and a
  controller still skips it.
- **The Live picks bar belongs to the triggers.** Once a game is selected, the bar along the
  bottom ("N selected · Add to multiview · Clear") is no D-pad stop. LT presses Add to multiview
  and RT presses Clear, instead of setting the volume, and the buttons and the legend show which
  trigger is which. A control marked `data-pad-trigger="<action>"` takes that button while it
  shows (`triggerFor` in `focusNav.ts`), once per press: a held trigger doesn't repeat, even after
  the bar goes away. A dialog over the page keeps the triggers on the volume. The mouse and the
  keyboard still reach the bar.

## Card menus on the Live page

Each game card (the hero, All games cards and rows, Your teams, Recommended today) and each channel
card has a menu (`src/components/ItemMenu.tsx`, `useItemMenu.ts`, `live/menus.tsx`):

- **Game:** Watch (or Go to the multiview when it is on a tile), Select for the multiview, Favorite
  or Unfavorite each team, Details.
- **Channel:** Watch, Add to Multiview (or Remove from Multiview when it is on a tile), Pin or Unpin,
  Details for the game on now and the next one.

It opens with a right-click, the ContextMenu key or Shift+F10, or by holding A for half a second
(`HOLD_MS` in `useControllerInput.ts`, which sends the ContextMenu key to the focused control). A
multiview tile's menu opens the same way. On those cards and tiles a short A acts when it is let
go; everywhere else A acts on the press. A Steam layout's Enter does the same while a controller is
the input. From the keyboard or a controller the first item takes focus, B or Esc closes the menu,
and focus goes back to the card.

While a controller is the input, the small toggles the menu has are no stops: the pins and the
team stars (`data-pad-skip`). The keyboard and the mouse still reach them. The Select boxes stay
stops, and A ticks them.

## The game page on Live

Details in a card's menu, a game's title, or Full matchup on an upcoming top event opens the game's page,
a dialog that fills the window (ez-032). Focus starts on the first button that can be used: Watch, so A
right after opening plays the game, then Add at game start before the start, or Back to Live when there
is nothing to do yet. Every card under the buttons is a stop, though A does nothing on it: the arrows and
the D-pad go from one to the next, scroll it into view and cross between the columns, so the whole page
can be read without a mouse. Tab goes through them in reading order and each has a name for a screen
reader. Up from the buttons reaches the top bar: Live, Multiview, News, Back to Live and ✕. B, Esc, Live,
Back to Live and ✕ close the page, and focus goes back to the game.

The ring on both game pages is `--gp-ring`: 3 px dark, 4 px amber and a glow, for the keyboard and a
controller alike. Skewed buttons carry it on their `::before`, so it follows their shape.

On the phone page the BOX SCORE, LEADERS and SCORING tabs keep Left and Right, with Home and End; Up and
Down leave them, and Down goes to the first card of the tab.

## Following a list on the multiview

Watch in multiview, Watching and Stop on each Recommended today list are ordinary stops. On the
multiview, Switch list and Stop are first in the side panel while a list is followed. Right from the
tiles reaches the panel, and Up from the first stream in it goes to Switch list, even when a tile is
nearer. After Stop, focus goes to the next control in the panel.

**L** opens the list picker in the panel, or from the control bar's List button when nothing is followed
or the panel is hidden. With no games on there is no control bar, so a hidden panel shows while the
picker is open. Focus starts on the current choice, Up and Down move, Enter or A picks, and Esc or B
closes it and puts focus back. Off is the first choice. View shows and hides the panel, and closes a
picker open in it. A controller has no button of its own for the picker.

## Clips on the Live page

A clip card is one stop, like a game card: Enter or A plays it. The player is a dialog with its own
buttons (Pause, Previous, Next, Open in browser, Close), because focus navigation can't reach the
buttons inside YouTube's frame. Focus starts on Pause, B or Esc closes the clip and focus goes back to
the card. LT and RT change the app's volume, which the clip follows. After a mouse click inside the
video the keyboard belongs to YouTube's player, so Esc reaches the app again only once focus is back on
one of the dialog's buttons.

## Back (B / Esc)

There is one back handler (`src/lib/backStack.ts`, shared with Android's back gesture). Each open
thing registers a layer with a priority, and back closes only the top one:

1. A tile menu, crop menu, swap picker, dock menu or the shortcuts sheet
2. A view inside Settings (a source's channels, a settings page), then Settings itself
3. Game fullscreen (desktop only): the multiview layout that hides the app chrome, linked to the
   app window. B / Esc leaves it before unpinning and restores a window this session fullscreened.
   In Steam Game Mode the window stays fullscreen, because under gamescope a window that leaves
   fullscreen renders small
4. A pinned tile (unpin)
5. The game page on Live
6. Feeds → News
7. The page you came from (Live, Multiview or News)

On the first page, with nothing open, back does nothing: it never quits the app. A keyboard Esc
typed into a text field on a page stays with the field, as before. Inside a dialog, Esc closes the
top layer as it did before. B from a controller goes back from anywhere.

## Search and text entry with a controller

1. Move to the field with the D-pad: Settings › Sources (find streams, search channels), Favorites
   (find a team), Feeds (feed address).
2. Press A. The field keeps focus with its text selected, ready to type. In Steam Game Mode the
   legend shows **Steam + X opens the keyboard**, and a toast says the same.
3. Type with the on-screen keyboard (Steam + X on a Deck) or a real keyboard.
4. Press Down to leave the field for the results, move with the D-pad, and press A to open one.
   B goes back from the field.

Whether the Steam keyboard opens by itself when a WebKitGTK field takes focus is not verified. See
the device checklist in [STEAM_DECK.md](STEAM_DECK.md).

## Button legend

The approved legend (Blitz, 2026-12-15) is: **A select · R3 Pin/unpin · X Mute all · Y Game
fullscreen · Hold A Options · B back · LB/RB pages · Menu Settings**
(`src/lib/input/legend.ts`).

A bar along the bottom (`src/components/ControllerHints.tsx`) shows while a controller is the active
input, with its glyphs. A button press makes the controller the input. So do the arrows, Enter and
Esc (what a Steam layout sends for its D-pad, A and B) while a controller is connected, or always
on a Steam Deck in Game Mode, so the bar shows even when Steam turns the controller into keys. Any
other key, or a click or tap, hides the bar. What it shows:

- **Live, Multiview, News:** Move · A Select · R3 Pin / unpin · X Mute all (Unmute all while muted) ·
  Y Game fullscreen · Hold A · Options · B Back · LB RB Pages, then LT RT Volume on the Multiview
  or View Side panel elsewhere, and Menu Settings.
- **The layout menu or another menu:** Move · A Choose layout (Choose) · B Close menu · LB RB Pages ·
  Menu Settings.
- **The Live picks bar** (games selected): Move · A Select (Tick on a box) · LT Add to multiview ·
  RT Clear · B Back · LB RB Pages.
- **Settings:** Move · A Select · B Close settings · LB RB Sections · Menu Close settings.
- **Setup:** Move · A Select · B Skip setup (step 1) or Back a step · LB RB Previous / next step ·
  Menu Settings.
- **A slider:** A says "Adjust"; while adjusting, the bar shows only "Change" (D-pad) and "Done" (A, B).

Each chip has a spoken name, so a screen reader says "Circle", not "○", and "Right stick click" for R3.
Setup's controller step (step 8) lists the same buttons with a live test.

## First-run setup

Setup (`src/components/Setup.tsx`, Blitz ez-007) opens by itself on a first run: no settings file
yet and no sources. Settings › Run setup again (under the section list, and the First-run setup row
in 01 Data) opens it from step 1 with every choice kept.

- **B / Esc:** on step 1, Skip setup; after that, one step back. The on-screen Skip setup (top right)
  is on every step. Skipping or finishing saves `setupDone`, so setup does not open again.
- **LB / RB:** previous / next step. Steps 02–08 can be skipped with Next.
- **Menu:** opens Settings over setup; B closes Settings first, then setup goes on.
- **X, Y, R3, LT / RT, View** do nothing while setup is open (no mute, fullscreen or pin behind it).
  Step 8's "Try it" box shows each button pressed. A and B pressed while the box has focus light up
  there instead of moving on or going back; the D-pad still moves focus away.
- **Focus order:** the step's content top to bottom, then Back, then Next. The step list is not a
  focus stop.

While a controller is connected, a keyboard's Enter counts as its A (that is what a Steam layout
sends), so on a tile it selects. With no controller connected, Enter pins the focused tile.

If the bar never shows with a controller in hand, the app sees neither the controller nor a
connected pad: Steam's Desktop layout turns it into keys, and Windows.Gaming.Input (or evdev) doesn't
list it. Launching through Steam with a gamepad layout fixes that.

## Code

| File | What |
|---|---|
| `crates/endzone-core/src/gamepad.rs` | Native pads → the standard layout (`PadHub`) |
| `src-tauri/src/gamepad.rs` | The shell's reader thread (gilrs) and the `pads` event |
| `src/lib/input/gamepad.ts` | Button map, deadzone, edges and repeat (`PadReader`) |
| `src/lib/input/spatial.ts` | Nearest box in a direction |
| `src/lib/input/focusNav.ts` | Candidates, scopes, tiles, text fields, composite widgets, scrolling into view, A, LB/RB tabs |
| `src/lib/input/activeInput.ts` | Active input and glyph tables |
| `src/lib/input/dedupe.ts` | One action per press |
| `src/lib/input/useControllerInput.ts` | The hook that wires them to the page |
| `src/lib/backStack.ts` | The back handler |
| `src/components/ControllerHints.tsx` | The legend |
| `src/components/ItemMenu.tsx`, `useItemMenu.ts`, `live/menus.tsx` | Live card menus |

The tests sit next to each file (`*.test.ts`). App-level behaviour is covered in
`src/App.controller.test.tsx`.
