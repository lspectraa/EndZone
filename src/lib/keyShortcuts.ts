/**
 * The keyboard bindings as `aria-keyshortcuts` values (Dec 7 audit, E4). Every control with a
 * binding carries its key, so a screen reader announces it on the control itself; the keys stay
 * visible in the shortcuts sheet (`?`). A test checks the controls and the sheet against this map.
 */
export const KEY = {
  collapse: 'H',
  syncEarlier: ',',
  syncLater: '.',
  mute: 'M',
  layout: 'G',
  list: 'L',
  director: 'D',
  quality: 'Q',
  captions: 'C',
  popOut: 'P',
  fullscreen: 'F',
  shortcuts: '?',
  back: 'B',
  notBreak: 'N',
  keep: 'K',
  sources: 'S',
  news: 'J',
  search: '/',
  close: 'Escape',
} as const;

/** How the shortcuts sheet writes a key (`Escape` is shown as `Esc`). */
export function keyLabel(key: string): string {
  return key === 'Escape' ? 'Esc' : key;
}
