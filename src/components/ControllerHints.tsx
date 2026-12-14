import { useEffect, useState } from 'react';
import { glyphFor, type HintAction, type InputState } from '../lib/input/activeInput';
import { isTextEntry } from '../lib/input/focusNav';
import type { AppScreen } from './TopBar';

interface Props {
  input: InputState;
  tv: boolean;
  screen: AppScreen;
  settingsOpen: boolean;
}

/** Focus is in a text field (the hint offers the Steam keyboard). */
function useTypingFocus(): boolean {
  const [typing, setTyping] = useState(() => isTextEntry(document.activeElement));
  useEffect(() => {
    const on = () => setTyping(isTextEntry(document.activeElement));
    document.addEventListener('focusin', on);
    document.addEventListener('focusout', on);
    return () => {
      document.removeEventListener('focusin', on);
      document.removeEventListener('focusout', on);
    };
  }, []);
  return typing;
}

type Hint = { actions: HintAction[]; label: string };

/**
 * The button legend along the bottom (ez-002), shown in TV mode or while a controller is the
 * active input. Controller glyphs (Xbox / PlayStation / generic) when a pad is active, keyboard
 * keys otherwise; a hint with no key on the active input is left out.
 */
export function ControllerHints({ input, tv, screen, settingsOpen }: Props) {
  const typing = useTypingFocus();
  const watch = screen === 'watch' && !settingsOpen;
  const pad = input.active === 'pad';
  const hints: Hint[] = [
    { actions: ['move'], label: 'Move' },
    { actions: ['activate'], label: typing ? 'Type' : watch ? 'Select · pin' : 'Select' },
    { actions: ['back'], label: 'Back' },
    ...(watch ? [{ actions: ['audio'], label: 'Sound' } as Hint] : []),
    { actions: ['fullscreen'], label: 'Fullscreen' },
    { actions: ['prevTab', 'nextTab'], label: settingsOpen ? 'Sections' : 'Pages' },
    ...(watch && pad ? [{ actions: ['volumeDown', 'volumeUp'], label: 'Volume' } as Hint] : []),
    { actions: ['view'], label: watch ? 'Tile menu · layout' : 'Side panel' },
    { actions: ['menu'], label: settingsOpen ? 'Close settings' : 'Settings' },
  ];
  const kind = pad ? input.family : 'key';
  return (
    <div className={`ctl-hints k-${kind}`} role="note" aria-label="Controls">
      {hints.map((h) => {
        const glyphs = h.actions.map((a) => glyphFor(input, a));
        if (glyphs.some((g) => g == null)) return null;
        return (
          <span className="ch" key={h.label}>
            {glyphs.map((g, i) => (
              <kbd key={i} className="gl" aria-label={g!.name}>
                {g!.text}
              </kbd>
            ))}
            <span className="cl">{h.label}</span>
          </span>
        );
      })}
      {tv && typing && (
        <span className="ch osk">
          <kbd className="gl">Steam</kbd>+<kbd className="gl">X</kbd>
          <span className="cl">opens the keyboard</span>
        </span>
      )}
    </div>
  );
}
