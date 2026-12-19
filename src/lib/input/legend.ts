/**
 * The controller legend in words (Blitz, approved 2026-12-15): what each button does everywhere.
 * The Shortcuts sheet and setup's controller step list it; the bottom hint bar shows the short
 * labels (`ControllerHints.tsx`). Glyphs come from `activeInput.ts`, so each pad family shows its
 * own letters.
 */
import type { HintAction } from './activeInput';

/** What has focus, as far as the legend cares. */
export type FocusKind = 'typing' | 'slider' | 'tile' | 'card' | 'layout' | 'menu' | 'check' | 'other';

/** One chip group in the hint bar. */
export type Hint = { actions: HintAction[]; label: string; hold?: boolean };

/** A button that presses a control right now (`data-pad-trigger`). */
export type Trigger = { action: HintAction; label: string };

/** The screens the legend knows (`TopBar`'s `AppScreen`). */
type Screen = 'home' | 'watch' | 'news' | 'feeds';

export interface LegendRow {
  actions: HintAction[];
  text: string;
  /** Held for half a second (`HOLD_MS`) rather than pressed. */
  hold?: boolean;
}

export const CONTROLLER_LEGEND: readonly LegendRow[] = [
  { actions: ['move'], text: 'Move focus (the left stick too)' },
  { actions: ['activate'], text: 'Select' },
  { actions: ['back'], text: 'Back, or close the top layer' },
  { actions: ['pin'], text: 'Pin / unpin the focused tile' },
  { actions: ['mute'], text: 'Mute all' },
  { actions: ['fullscreen'], text: 'Game fullscreen' },
  { actions: ['activate'], text: 'Hold A (½ s): Options, a card’s or tile’s menu', hold: true },
  { actions: ['prevTab', 'nextTab'], text: 'Previous / next page' },
  { actions: ['volumeDown', 'volumeUp'], text: 'Volume down / up' },
  { actions: ['view'], text: 'Side panel' },
  { actions: ['menu'], text: 'Settings' },
];

/** The one-line summary (docs, the Shortcuts sheet). */
export const LEGEND_LINE =
  'A select · R3 Pin/unpin · X Mute all · Y Game fullscreen · Hold A Options · B back · LB/RB pages · Menu Settings';

/**
 * The legend's rows for what is open and focused (docs/CONTROLLER.md "Button legend"). The page
 * legend is the approved mapping: A Select · R3 Pin / unpin · X Mute all · Y Game fullscreen ·
 * Hold A · Options · B Back · LB/RB Pages · Menu Settings, plus the volume on the Multiview and
 * the side panel elsewhere.
 */
export function legendHints(o: {
  screen: Screen;
  focus: FocusKind;
  settingsOpen: boolean;
  setupStep: number | null;
  adjusting: boolean;
  muted: boolean;
  triggers: readonly Trigger[];
  /** The A button's glyph for "Hold A · Options", or null with no controller (no hold). */
  holdGlyph: string | null;
}): Hint[] {
  const select = o.focus === 'typing' ? 'Type' : o.focus === 'slider' ? 'Adjust' : 'Select';
  if (o.adjusting)
    return [
      { actions: ['move'], label: 'Change' },
      { actions: ['activate', 'back'], label: 'Done' },
    ];
  if (o.settingsOpen)
    return [
      { actions: ['move'], label: 'Move' },
      { actions: ['activate'], label: select },
      { actions: ['back'], label: 'Close settings' },
      { actions: ['prevTab', 'nextTab'], label: 'Sections' },
      { actions: ['menu'], label: 'Close settings' },
    ];
  if (o.setupStep != null)
    return [
      { actions: ['move'], label: 'Move' },
      { actions: ['activate'], label: select },
      { actions: ['back'], label: o.setupStep <= 1 ? 'Skip setup' : 'Back a step' },
      { actions: ['prevTab', 'nextTab'], label: 'Previous / next step' },
      { actions: ['menu'], label: 'Settings' },
    ];
  if (o.focus === 'layout' || o.focus === 'menu')
    return [
      { actions: ['move'], label: 'Move' },
      { actions: ['activate'], label: o.focus === 'layout' ? 'Choose layout' : 'Choose' },
      { actions: ['back'], label: 'Close menu' },
      { actions: ['prevTab', 'nextTab'], label: 'Pages' },
      { actions: ['menu'], label: 'Settings' },
    ];
  // The Live picks bar: LT and RT press its buttons (named for them), the rest stays short.
  if (o.triggers.length)
    return [
      { actions: ['move'], label: 'Move' },
      { actions: ['activate'], label: o.focus === 'check' ? 'Tick' : select },
      ...o.triggers.map((t): Hint => ({ actions: [t.action], label: t.label })),
      { actions: ['back'], label: 'Back' },
      { actions: ['prevTab', 'nextTab'], label: 'Pages' },
    ];
  const watch = o.screen === 'watch';
  return [
    { actions: ['move'], label: 'Move' },
    { actions: ['activate'], label: select },
    { actions: ['pin'], label: 'Pin / unpin' },
    { actions: ['mute'], label: o.muted ? 'Unmute all' : 'Mute all' },
    { actions: ['fullscreen'], label: 'Game fullscreen' },
    ...(o.holdGlyph
      ? [{ actions: ['activate'], label: `Hold ${o.holdGlyph} · Options`, hold: true } as Hint]
      : []),
    { actions: ['back'], label: 'Back' },
    { actions: ['prevTab', 'nextTab'], label: 'Pages' },
    watch
      ? { actions: ['volumeDown', 'volumeUp'], label: 'Volume' }
      : { actions: ['view'], label: 'Side panel' },
    { actions: ['menu'], label: 'Settings' },
  ];
}
