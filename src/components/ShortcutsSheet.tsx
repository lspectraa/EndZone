import { useEffect, useRef } from 'react';
import { Heading, KickerLine } from './Heading';
import { KEY } from '../lib/keyShortcuts';

type Row = [keys: string[], text: string, isNew?: boolean];
const GROUPS: [string, Row[]][] = [
  [
    'Tiles',
    [
      [['←', '↑', '↓', '→'], 'Move focus (also the D-pad and left stick)', true],
      [['1', '–', '8'], 'Focus a tile'],
      [['Enter'], 'Pin / unpin the focused tile (R3 on a controller)'],
      [['Z'], 'Make the focused tile main', true],
      [['W'], 'Swap the game on the focused tile', true],
      [['G'], 'Next layout (1 → 8 tiles)', true],
      [['L'], 'Watch a recommended list: choose, switch or stop', true],
      [['Esc'], 'Back: close a menu, unpin, the page before'],
      [['Menu', 'Shift+F10'], 'A card’s or tile’s menu (also a right-click, the ⋮ button, or hold A)', true],
    ],
  ],
  [
    'Controller',
    [
      [['A'], 'Select. On a tile: select it and make it main', true],
      [['R3'], 'Pin / unpin the focused tile', true],
      [['X'], 'Mute all', true],
      [['Y'], 'Game fullscreen', true],
      [['Hold A'], 'Options: a card’s or tile’s menu', true],
      [['B'], 'Back', true],
      [['LB', 'RB'], 'Previous / next page', true],
      [['Menu'], 'Settings, everywhere (setup too)', true],
    ],
  ],
  [
    'Audio',
    [
      [['M'], 'Mute / unmute all streams', true],
      [['−', '+'], 'Volume ±5, all streams', true],
      [['V'], 'Hear the focused tile, when the director is off', true],
    ],
  ],
  [
    'Controls',
    [
      [['H'], 'Collapse / expand controls', true],
      [[',', '.'], 'Score sync −/+ 0.5 s', true],
      [['R'], 'Retry a tile that won’t play', true],
    ],
  ],
  [
    'Director & breaks',
    [
      [['D'], 'Director on/off'],
      [['B'], 'It’s back (end a break)'],
      [['N'], 'Not a break'],
      [['K'], 'Keep watching a final', true],
      [['S'], 'Sources'],
    ],
  ],
  [
    'View',
    [
      [['Q'], 'Quality', true],
      [['C'], 'Closed captions', true],
      [['P'], 'Pop out the audio tile', true],
      [['F'], 'Game fullscreen (hides the chrome)', true],
      [['J'], 'News', true],
      [['/'], 'Search games on Live', true],
      [['?'], 'This sheet', true],
    ],
  ],
  [
    'Mouse',
    [
      [['Click'], 'Select and feature a tile'],
      [['2×'], 'Make main', true],
      [['Drag'], 'Volume', true],
    ],
  ],
];

/** The keyboard sheet (`?`). Traps focus on its Close button and hands focus back on close. */
export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => back?.focus?.();
  }, []);
  return (
    <div
      className="sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="keys-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          close.current?.focus();
        }
        e.stopPropagation();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="in">
        <KickerLine
          label="Keyboard"
          stat="multiview · works whenever a text field isn’t focused"
          decorative
        />
        <Heading id="keys-title" lines="Shortcuts" tone="amber" run={120} />
        <button
          ref={close}
          type="button"
          className="fbtn sm close"
          aria-keyshortcuts={KEY.close}
          onClick={onClose}
        >
          Close
        </button>
        <div className="kgrid">
          {GROUPS.map(([title, rows]) => (
            <div key={title}>
              <h3>{title}</h3>
              <dl>
                {rows.map(([keys, text, isNew]) => (
                  <div className="kr" key={text}>
                    <dt>{keys.map((k) => (k === '–' ? <span key={k}>–</span> : <kbd key={k}>{k}</kbd>))}</dt>
                    <dd>
                      {text}
                      {isNew ? <span className="nw">NEW</span> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
