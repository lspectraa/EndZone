# Controller and keyboard navigation (ez-002)

The desktop app works with a keyboard alone, with a gamepad (Xbox, PlayStation or generic), or
on a Steam Deck. The phone UI is unchanged. Steam Deck setup, TV mode and packaging are in
[STEAM_DECK.md](STEAM_DECK.md).

## Keyboard first

Everything a controller does is done with the arrow keys, Enter and Esc as well. A Steam Deck
under Steam's keyboard-style layouts (and its Desktop controls) sends exactly those keys: D-pad =
arrows, A = Enter, B = Esc. So the app never depends on the webview seeing a gamepad.

The Gamepad API is an extra. While a pad is connected, `navigator.getGamepads()` is polled once per
animation frame (`src/lib/input/useControllerInput.ts`). The D-pad, A and B are turned into the same
arrow / Enter / Esc keys, so they reach the same handlers. The other buttons call the app directly.
When a Deck sends a key and the webview also sees the pad for one press, only the first one counts.
The other is dropped inside a 120 ms window (`src/lib/input/dedupe.ts`).

**Nav mode** is on when TV mode is on, or when a controller was the last input. In nav mode the
arrow keys move focus between controls. Off nav mode the desktop keymap is as it was, so ↑/↓ still
change the volume and nothing else moves.

## Default button map

| Xbox / Deck | PlayStation | Generic pad | Keyboard | Action |
|---|---|---|---|---|
| D-pad, left stick | D-pad, left stick | left stick | Arrow keys | Move focus |
| A | ✕ | 1 | Enter | Select. On a tile: pin it. On a text field: start typing |
| B | ○ | 2 | Esc | Back: close the top menu, dialog or panel, then step back (below) |
| X | □ | 3 | V | Give the sound to the focused tile; again clears it. While the director is on it picks the sound, and X says so |
| Y | △ | 4 | F | Multiview fullscreen on/off. Y does not turn it off in TV mode |
| LB / RB | L1 / R1 | — | — | Previous / next page (Live · Multiview · News). In Settings: previous / next section |
| LT / RT | L2 / R2 | — | ↑ / ↓ (desktop only) | Volume down / up |
| View | Create | — | ContextMenu key or Shift+F10 (on a tile) | On a tile: its menu. On Multiview: the layout menu. Elsewhere: the side panel |
| Menu | Options | — | — | Open / close Settings |
| L3, R3, right stick | L3, R3, right stick | — | — | Not used |
| Guide / Steam, QAM (…) | PS | — | — | **Never bound.** Steam keeps them for itself; the app doesn't read them |

A "generic" pad is one whose browser mapping isn't `standard`. Only its first four buttons and its
left stick are used, because only their meaning doesn't depend on the pad's layout. The back grips
(L4, L5, R4, R5) and anything past button 16 are ignored. You can map them to keys in Steam Input.

Glyph names come from `Gamepad.id`. Sony's vendor id `054c` or a PlayStation name shows
✕ ○ □ △ / L1 R1 / Options Create. Microsoft (`045e`), Valve (`28de`, the Deck and Steam's virtual
pad) and Xbox names show A B X Y / LB RB / Menu View. Anything else gets numbers.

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
- The ring is 4 px in `--focus` (`src/styles/controller.css`). It shows on `:focus-visible`, and
  always in TV mode or while a pad is the active input (`.ez-tv` / `.ez-pad` on `<html>`, so menus
  rendered outside the app get it too). Tiles draw it inside their edge so neighbours don't cover it.
- The next control in a direction is the nearest box past the current one's edge, weighting
  sideways distance 3× (`src/lib/input/spatial.ts`). If nothing lies wholly past the edge, any
  control whose centre lies that way counts. With nothing focused, the first press focuses the
  top-left control.
- Focus stays inside the open menu or dialog (`role="menu"`, `role="dialog"`, `aria-modal`). Hidden,
  `inert`, `aria-hidden` and zero-size controls are skipped.
- **A multiview tile is one stop.** The buttons inside other tiles are skipped. A tile's actions are
  A (pin), X (sound) and its menu (View, or the ContextMenu key). The menu holds pin, mute, not a
  break, it's back, keep watching, swap in a live game, find another stream, remove and Sources.
  Closing it returns focus to the tile. The tile's own buttons (picture crop, the break band's "Not a
  break") are reached from the tile only when no other tile lies that way.
- In a text field, Left/Right move the caret until it reaches the end, then leave the field. Up/Down
  leave a one-line field. A textarea keeps every arrow.
- Sliders, radio rows, tabs, menus and selects keep the arrows along their own axis. The cross axis
  always leaves them, so a controller can't get stuck on the volume slider.

## Back (B / Esc)

There is one back handler (`src/lib/backStack.ts`, shared with Android's back gesture). Each open
thing registers a layer with a priority, and back closes only the top one:

1. A tile menu, crop menu, swap picker, dock menu or the shortcuts sheet
2. A view inside Settings (a source's channels, a settings page), then Settings itself
3. Multiview fullscreen (desktop only). B / Esc leaves it before unpinning. In TV mode the window
   stays fullscreen, because under gamescope a window that leaves fullscreen renders small
4. A pinned tile (unpin)
5. The Live game sheet
6. Feeds → News
7. The page you came from (Live, Multiview or News)

On the first page, with nothing open, back does nothing: it never quits the app. A keyboard Esc
typed into a text field on a page stays with the field, as before. Inside a dialog, Esc closes the
top layer as it did before. B from a controller goes back from anywhere.

## Search and text entry with a controller

1. Move to the field with the D-pad: Settings › Sources (find streams, search channels), Favorites
   (find a team), Feeds (feed address).
2. Press A. The field keeps focus with its text selected, ready to type. In TV mode the legend shows
   **Steam + X opens the keyboard**, and a toast says the same.
3. Type with the on-screen keyboard (Steam + X on a Deck) or a real keyboard.
4. Press Down to leave the field for the results, move with the D-pad, and press A to open one.
   B goes back from the field.

Whether the Steam keyboard opens by itself when a WebKitGTK field takes focus is not verified. See
the device checklist in [STEAM_DECK.md](STEAM_DECK.md).

## Button legend

A bar along the bottom (`src/components/ControllerHints.tsx`) shows in TV mode or while a controller is
the active input. It shows controller glyphs when a pad is active, and in TV mode it starts on them.
A Deck's D-pad, A and B in keyboard mode count as the pad in TV mode. It shows keys after any other
key press, and hints without a key are left out. A click or tap counts as the pointer. Each chip has
a spoken name, so a screen reader says "Circle", not "○".

## Code

| File | What |
|---|---|
| `src/lib/input/gamepad.ts` | Button map, deadzone, edges and repeat (`PadReader`) |
| `src/lib/input/spatial.ts` | Nearest box in a direction |
| `src/lib/input/focusNav.ts` | Candidates, scopes, tiles, text fields, composite widgets, A, LB/RB tabs |
| `src/lib/input/activeInput.ts` | Active input and glyph tables |
| `src/lib/input/dedupe.ts` | One action per press |
| `src/lib/input/useControllerInput.ts` | The hook that wires them to the page |
| `src/lib/backStack.ts` | The back handler |
| `src/components/ControllerHints.tsx` | The legend |

The tests sit next to each file (`*.test.ts`). App-level behaviour is covered in
`src/App.controller.test.tsx`.
