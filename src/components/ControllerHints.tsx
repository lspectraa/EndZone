import { useEffect, useState } from 'react';
import { glyphFor, type InputState } from '../lib/input/activeInput';
import { isTextEntry, padTriggers } from '../lib/input/focusNav';
import { legendHints, type FocusKind, type Trigger } from '../lib/input/legend';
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
  /** First-run setup is open on this step (1–9), or null. B skips on step 1, steps back after. */
  setupStep?: number | null;
}

function focusKind(): FocusKind {
  const el = document.activeElement;
  if (isTextEntry(el)) return 'typing';
  if (el?.closest('[role="slider"], input[type="range"]')) return 'slider';
  if (el?.closest('#lmenu')) return 'layout';
  if (el?.closest('[role="menu"], .pop[role="dialog"]')) return 'menu';
  if (el?.closest('[data-tile]')) return 'tile';
  if (el instanceof HTMLInputElement && el.type === 'checkbox') return 'check';
  if (el?.closest('[data-item-menu]')) return 'card';
  return 'other';
}

/**
 * What has focus: a text field (the hint offers the Steam keyboard), a slider (A adjusts it), the
 * layout menu or another menu (A chooses, B closes), a tile, a Live card with a menu.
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

export function ControllerHints({
  input,
  deck,
  screen,
  settingsOpen,
  adjusting = false,
  muted = false,
  setupStep = null,
}: Props) {
  const focus = useFocusKind();
  const triggers = useTriggers();
  const typing = focus === 'typing';
  const pad = input.active === 'pad';
  const hints = legendHints({
    screen,
    // A keyboard's arrows change a slider at once: no "Adjust" step.
    focus: !pad && focus === 'slider' ? 'other' : focus,
    settingsOpen,
    setupStep,
    adjusting,
    muted,
    triggers,
    holdGlyph: pad ? (glyphFor(input, 'activate')?.text ?? null) : null,
  });
  const kind = pad ? input.family : 'key';
  return (
    <div className={`ctl-hints k-${kind}`} role="note" aria-label="Controls">
      {hints.map((h) => {
        const glyphs = h.actions.map((a) => glyphFor(input, a));
        if (glyphs.some((g) => g == null)) return null;
        return (
          <span className="ch" key={`${h.actions.join('+')}${h.hold ? ' hold' : ''}`}>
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
