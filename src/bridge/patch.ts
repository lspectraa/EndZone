import type { UiSnapshot } from '../types';

/**
 * What changed between two snapshots (ez-039), as `crates/endzone-core/src/patch.rs` writes it:
 * new values in `set`, one level down in `in`, and fields that are gone in `del`. A list is
 * changed by place.
 */
export interface Patch {
  set?: Record<string, unknown>;
  in?: Record<string, Patch>;
  del?: string[];
}

/**
 * The value with the changes made. Nothing is written into `old`, and everything the patch does not
 * reach is the same object as before, so a card whose game did not change gets the same props.
 */
export function applyPatch<T>(old: T, patch: Patch): T {
  const next = (Array.isArray(old) ? [...old] : { ...old }) as Record<string, unknown>;
  for (const [name, value] of Object.entries(patch.set ?? {})) next[name] = value;
  for (const [name, inner] of Object.entries(patch.in ?? {})) next[name] = applyPatch(next[name], inner);
  for (const name of patch.del ?? []) delete next[name];
  return next as T;
}

/** The answer of `get_snapshot`. */
export interface Whole {
  seq: number;
  snapshot: UiSnapshot;
}

/** A `snapshot` event: the difference from the one numbered `base`, or a whole snapshot. */
export type Update = Whole | { seq: number; base: number; patch: Patch };

/**
 * Puts the shell's `snapshot` events back together. When one was missed or two came in the wrong
 * order it reads the whole snapshot again.
 */
export class SnapshotFeed {
  private now: Whole | null = null;
  private reading = false;
  /** Events that came during a read. The answer may or may not have them in it. */
  private held: Update[] = [];

  constructor(
    private readonly read: () => Promise<Whole>,
    private readonly show: (s: UiSnapshot) => void,
  ) {}

  async start(): Promise<void> {
    this.reading = true;
    // A failed read is tried again with the next event, within a second.
    const whole = await this.read().catch(() => null);
    this.reading = false;
    const updates = whole ? [whole, ...this.held] : this.held;
    this.held = [];
    let newer = false;
    for (const update of updates) newer = this.step(update) || newer;
    if (newer && this.now) this.show(this.now.snapshot);
  }

  take(update: Update): void {
    if (this.reading) {
      this.held.push(update);
      return;
    }
    const last = this.now?.seq ?? 0;
    if (this.step(update) && this.now) this.show(this.now.snapshot);
    else if (update.seq > last) void this.start();
  }

  /** Whether the update led to a newer snapshot. */
  private step(update: Update): boolean {
    if (update.seq <= (this.now?.seq ?? 0)) return false;
    if ('snapshot' in update) this.now = update;
    else if (this.now && update.base === this.now.seq)
      this.now = { seq: update.seq, snapshot: applyPatch(this.now.snapshot, update.patch) };
    else return false;
    return true;
  }
}
