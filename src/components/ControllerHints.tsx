import { useEffect, useState } from 'react';
import { glyphFor, type HintAction, type InputState } from '../lib/input/activeInput';
import { isTextEntry, padTriggers } from '../lib/input/focusNav';
import type { AppScreen } from './TopBar';

interface Props {
  input: InputState;
  /** SteamOS Game Mode: a text field offers the Steam keyboard. */
  deck: boolean;
  screen: AppScreen;
  settingsOpen: boolean;
  /** A controller is adjusting a slider (`useControllerInput`). */
  adjusting?: boolean;
  /** Every stream is muted (X's label says what it will do). */
  muted?: boolean;
}

type FocusKind = 'typing' | 'slider' | 'tile' | 'card' | 'other';

function focusKind(): FocusKind {
  const el = document.activeElement;
  if (isTextEntry(el)) return 'typing';
  if (el?.closest('[role="slider"], input[type="range"]')) return 'slider';
  if (el?.closest('[data-tile]')) return 'tile';
  if (el?.closest('[data-item-menu]')) return 'card';
  return 'other';
}

/**
 * What has focus: a text field (the hint offers the Steam keyboard), a slider (A adjusts it), a
 * tile (View opens its menu), a Live card with a menu (hold A).
 */
function useFocusKind(): FocusKind {
  const [kind, setKind] = useState<FocusKind>(focusKind);
  useEffect(() => {
    const on = () => setKind(focusKind());
    document.addEventListener('focusin', on);
    document.addEventListener('focusout', on);
    return () => {
      document.removeEventListener('focusin', on);
      document.removeEventListener('focusout', on);
    };
  }, []);
  return kind;
}

type Hint = { actions: HintAction[]; label: string; hold?: boolean };

type Trigger = { action: HintAction; label: string };

const sameTriggers = (a: Trigger[], b: Trigger[]) =>
  a.length === b.length && a.every((t, i) => t.action === b[i]?.action && t.label === b[i]?.label);

/**
 * The controls a button presses right now (`data-pad-trigger`: LT / RT on the Live picks bar).
 * Read again when the page changes or focus moves into or out of a dialog.
 */
function useTriggers(): Trigger[] {
  const read = () => padTriggers() as Trigger[];
  const [list, setList] = useState<Trigger[]>(read);
  useEffect(() => {
    const sync = () =>
      setList((cur) => {
        const next = read();
        return sameTriggers(cur, next) ? cur : next;
      });
    const watch = new MutationObserver(sync);
    watch.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('focusin', sync);
    sync();
    return () => {
      watch.disconnect();
      document.removeEventListener('focusin', sync);
    };
  }, []);
  return list;
}

/**
 * The button legend along the bottom (ez-002), shown while a controller is the active input.
 * Controller glyphs (Xbox / PlayStation / generic) when a pad is active, keyboard keys otherwise;
 * a hint with no key on the active input is left out.
 */
export function ControllerHints({
  input,
  deck,
  screen,
  settingsOpen,
  adjusting = false,
  muted = false,
}: Props) {
  const focus = useFocusKind();
  const triggers = useTriggers();
  // A trigger that presses a control (LT: Add to multiview) is named for it, not its usual job.
  const taken = new Set<HintAction>(triggers.map((t) => t.action));
  const typing = focus === 'typing';
  const watch = screen === 'watch' && !settingsOpen;
  const onTile = watch && focus === 'tile';
  const pad = input.active === 'pad';
  // Holding A opens the menu of a Live card or a tile (a keyboard has the ContextMenu key).
  const holdMenu = pad && (focus === 'card' || onTile);
  // A controller adjusts a slider after A; the keyboard's arrows change it at once.
  const slider = pad && focus === 'slider';
  const select = typing ? 'Type' : slider ? 'Adjust' : onTile ? 'Select · pin' : 'Select';
  const hints: Hint[] = adjusting
    ? [
        { actions: ['move'], label: 'Change' },
        { actions: ['activate', 'back'], label: 'Done' },
      ]
    : [
        { actions: ['move'], label: 'Move' },
        { actions: ['activate'], label: select },
        ...(holdMenu ? [{ actions: ['activate'], label: 'Options', hold: true } as Hint] : []),
        { actions: ['back'], label: 'Back' },
        ...triggers.map((t): Hint => ({ actions: [t.action], label: t.label })),
        ...(watch ? [{ actions: ['mute'], label: muted ? 'Unmute' : 'Mute' } as Hint] : []),
        { actions: ['fullscreen'], label: 'Fullscreen' },
        { actions: ['prevTab', 'nextTab'], label: settingsOpen ? 'Sections' : 'Pages' },
        ...(watch && !taken.has('volumeDown') && !taken.has('volumeUp')
          ? [{ actions: ['volumeDown', 'volumeUp'], label: 'Volume' } as Hint]
          : []),
        ...(settingsOpen ? [] : [{ actions: ['view'], label: onTile ? 'Tile menu' : 'Side panel' } as Hint]),
        { actions: ['menu'], label: settingsOpen ? 'Close settings' : 'Settings' },
      ];
  const kind = pad ? input.family : 'key';
  return (
    <div className={`ctl-hints k-${kind}`} role="note" aria-label="Controls">
      {hints.map((h) => {
        const glyphs = h.actions.map((a) => glyphFor(input, a));
        if (glyphs.some((g) => g == null)) return null;
        return (
          <span className="ch" key={`${h.actions.join('+')}${h.hold ? ' hold' : ''}`}>
            {h.hold && <span className="cl">Hold</span>}
            {glyphs.map((g, i) => (
              <kbd key={i} className="gl" aria-label={g!.name}>
                {g!.text}
              </kbd>
            ))}
            <span className="cl">{h.label}</span>
          </span>
        );
      })}
      {deck && typing && (
        <span className="ch osk">
          <kbd className="gl">Steam</kbd>+<kbd className="gl">X</kbd>
          <span className="cl">opens the keyboard</span>
        </span>
      )}
    </div>
  );
}
