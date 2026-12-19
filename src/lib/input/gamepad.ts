/**
 * Gamepad API → app actions (ez-002). Pure: the hook in `useControllerInput.ts` polls
 * `navigator.getGamepads()` once per animation frame and passes plain snapshots here.
 *
 * Pads come from the webview's Gamepad API and from the desktop shell, which reads controllers
 * natively (`endzone-core/src/gamepad.rs`) in the same standard layout. Every pad's buttons are
 * merged, so a controller that shows up twice (seen by both, or Steam's virtual pad next to the
 * real one) acts once. The left stick moves like the D-pad.
 * Actions fire on the press edge; held directions and volume repeat after a delay.
 */

/**
 * Button indices of the W3C "standard" mapping (Xbox names). The slots go by position, not by
 * the letter printed on the button: 0 is the bottom face button (Xbox A, PlayStation Cross,
 * Nintendo B), 1 the right one, 2 the left one, 3 the top one. So X (left) and Y (top) are the
 * same place on every controller.
 */
export const BTN = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  VIEW: 8,
  MENU: 9,
  L3: 10,
  R3: 11,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
  /** Guide / PS / Steam. Never bound: Steam keeps it (and the QAM button) for itself. */
  HOME: 16,
} as const;

export type Direction = 'up' | 'down' | 'left' | 'right';
export type PadAction =
  | Direction
  | 'activate'
  | 'back'
  | 'mute'
  | 'pin'
  | 'fullscreen'
  | 'prevTab'
  | 'nextTab'
  | 'menu'
  | 'view'
  | 'volumeDown'
  | 'volumeUp';

/**
 * The default button map (docs/CONTROLLER.md). Index → action; unlisted buttons do nothing.
 * R3 (the right-stick click) pins or unpins the focused tile (Blitz, 2026-12-15). L3, the right
 * stick's axes, Guide / Steam, QAM and the back grips stay unbound.
 */
export const DEFAULT_BUTTON_MAP: Readonly<Record<number, PadAction>> = {
  [BTN.A]: 'activate',
  [BTN.B]: 'back',
  [BTN.X]: 'mute',
  [BTN.Y]: 'fullscreen',
  [BTN.LB]: 'prevTab',
  [BTN.RB]: 'nextTab',
  [BTN.LT]: 'volumeDown',
  [BTN.RT]: 'volumeUp',
  [BTN.VIEW]: 'view',
  [BTN.MENU]: 'menu',
  [BTN.R3]: 'pin',
  [BTN.UP]: 'up',
  [BTN.DOWN]: 'down',
  [BTN.LEFT]: 'left',
  [BTN.RIGHT]: 'right',
};

/**
 * Controllers without the standard mapping: only the four face buttons (first four on nearly
 * every pad) and the left stick, whose meaning doesn't depend on the layout.
 */
const GENERIC_BUTTON_MAP: Readonly<Record<number, PadAction>> = {
  0: 'activate',
  1: 'back',
  2: 'mute',
  3: 'fullscreen',
};

/** Held actions that repeat (focus moves, volume steps). The rest fire once per press. */
export const REPEATS: ReadonlySet<PadAction> = new Set<PadAction>([
  'up',
  'down',
  'left',
  'right',
  'volumeDown',
  'volumeUp',
]);

export interface PadConfig {
  /** Stick travel (0–1) that counts as a direction. */
  deadzone: number;
  /** Trigger travel (0–1) that counts as a press (LT/RT are analog). */
  triggerThreshold: number;
  /** A held direction repeats after this long… */
  repeatDelayMs: number;
  /** …then this often. */
  repeatIntervalMs: number;
}

export const DEFAULT_PAD_CONFIG: PadConfig = {
  deadzone: 0.5,
  triggerThreshold: 0.5,
  repeatDelayMs: 400,
  repeatIntervalMs: 130,
};

/** What the hook reads from a `Gamepad` (plain data, so tests need no browser). */
export interface PadSnapshot {
  index: number;
  id: string;
  mapping: string;
  connected?: boolean;
  buttons: readonly { pressed: boolean; value: number }[];
  axes: readonly number[];
}

/** Copy the fields we use out of a live `Gamepad` (its arrays are reused between frames). */
export function snapshotOf(g: Gamepad): PadSnapshot {
  return {
    index: g.index,
    id: g.id,
    mapping: g.mapping,
    connected: g.connected,
    buttons: Array.from(g.buttons, (b) => ({ pressed: b.pressed, value: b.value })),
    axes: Array.from(g.axes),
  };
}

/** The left stick as at most one direction: the stronger axis, past the deadzone. */
export function stickDirection(x: number, y: number, deadzone: number): Direction | null {
  const ax = Number.isFinite(x) ? x : 0;
  const ay = Number.isFinite(y) ? y : 0;
  if (Math.max(Math.abs(ax), Math.abs(ay)) < deadzone) return null;
  if (Math.abs(ax) >= Math.abs(ay)) return ax < 0 ? 'left' : 'right';
  return ay < 0 ? 'up' : 'down';
}

function pressed(b: { pressed: boolean; value: number } | undefined, analog: boolean, threshold: number) {
  if (!b) return false;
  return analog ? b.pressed || b.value >= threshold : b.pressed;
}

/** Every action held on any connected pad right now. */
export function heldActions(pads: readonly (PadSnapshot | null)[], cfg: PadConfig = DEFAULT_PAD_CONFIG) {
  const held = new Set<PadAction>();
  for (const pad of pads) {
    if (!pad || pad.connected === false) continue;
    const standard = pad.mapping === 'standard';
    const map = standard ? DEFAULT_BUTTON_MAP : GENERIC_BUTTON_MAP;
    pad.buttons.forEach((b, i) => {
      const action = map[i];
      if (!action) return;
      const analog = standard && (i === BTN.LT || i === BTN.RT);
      if (pressed(b, analog, cfg.triggerThreshold)) held.add(action);
    });
    const dir = stickDirection(pad.axes[0] ?? 0, pad.axes[1] ?? 0, cfg.deadzone);
    if (dir) held.add(dir);
  }
  return held;
}

/**
 * Edge detection and repeat. `step` takes this frame's pads and the time, and returns the
 * actions to run now: each newly pressed action once, then held repeating ones on the
 * delay/interval clock. Releasing an action and pressing it again fires it again.
 */
export class PadReader {
  private held = new Map<PadAction, { since: number; last: number }>();

  constructor(private cfg: PadConfig = DEFAULT_PAD_CONFIG) {}

  step(pads: readonly (PadSnapshot | null)[], now: number): PadAction[] {
    const cur = heldActions(pads, this.cfg);
    const out: PadAction[] = [];
    for (const action of cur) {
      const h = this.held.get(action);
      if (!h) {
        this.held.set(action, { since: now, last: now });
        out.push(action);
      } else if (
        REPEATS.has(action) &&
        now - h.since >= this.cfg.repeatDelayMs &&
        now - h.last >= this.cfg.repeatIntervalMs
      ) {
        h.last = now;
        out.push(action);
      }
    }
    for (const action of [...this.held.keys()]) if (!cur.has(action)) this.held.delete(action);
    return out;
  }

  /** Something is held, so a frame may owe a repeat. */
  holding(): boolean {
    return this.held.size > 0;
  }

  /** `action` is held right now (as of the last `step`). */
  isHeld(action: PadAction): boolean {
    return this.held.has(action);
  }

  /** Forget what was held (the window lost focus; a press on return counts as new). */
  reset(): void {
    this.held.clear();
  }
}
