import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UiSnapshot } from '../../types';
import {
  addTile,
  initialSlots,
  keepPromotion,
  removeTile,
  slotInput,
  slotInsight,
  stepSlots,
  swapTile,
  togglePin,
  type SlotAction,
  type SlotConfig,
  type SlotInput,
  type SlotInsight,
  type SlotRefusal,
  type SlotState,
} from './tileSlots';
import { playableHere } from './view';

export interface TileSlots {
  state: SlotState;
  input: SlotInput | null;
  insight: SlotInsight | null;
  keep: (id: number) => SlotRefusal | null;
  pin: (tile: number) => SlotRefusal | null;
  swap: (outgoing: number, incoming: number) => SlotRefusal | null;
  add: (tile: number) => SlotRefusal | null;
  remove: (tile: number) => SlotRefusal | null;
}

/** The 4-tile layer over the engine snapshots (one step per snapshot). */
export function useTileSlots(snap: UiSnapshot | null, cfg: SlotConfig): TileSlots {
  const [state, setState] = useState<SlotState>(initialSlots);
  const ref = useRef(state);
  ref.current = state;
  const input = useMemo(() => (snap ? slotInput(snap, playableHere) : null), [snap]);
  const inputRef = useRef(input);
  inputRef.current = input;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  useEffect(() => {
    if (!input) return;
    setState((s) => stepSlots(s, input, cfg));
  }, [input, cfg]);

  const act = useCallback((f: (s: SlotState, i: SlotInput, c: SlotConfig) => SlotAction) => {
    const i = inputRef.current;
    if (!i) return 'not_playable' as const;
    const r = f(ref.current, i, cfgRef.current);
    if (r.refused) return r.refused;
    ref.current = r.state;
    setState(r.state);
    return null;
  }, []);

  const insight = useMemo(() => (input ? slotInsight(state, input, cfg) : null), [state, input, cfg]);

  return {
    state,
    input,
    insight,
    keep: useCallback((id) => act((s, i, c) => keepPromotion(s, i, c, id)), [act]),
    pin: useCallback((t) => act((s, _i, c) => togglePin(s, c, t)), [act]),
    swap: useCallback((o, n) => act((s, i, c) => swapTile(s, i, c, o, n)), [act]),
    add: useCallback((t) => act((s, i, c) => addTile(s, i, c, t)), [act]),
    remove: useCallback((t) => act((s, i, c) => removeTile(s, i, c, t)), [act]),
  };
}

export const REFUSAL_TEXT: Record<SlotRefusal, string> = {
  not_shown: 'That game isn’t on screen',
  already_shown: 'Already on screen',
  not_playable: 'That stream doesn’t play on the phone',
  pin_limit: 'One screen stays free for the director. Unpin a tile first',
  holds_audio: 'That tile has the audio. Listen to another game first',
  is_program: 'That’s the program. The director keeps it on screen',
  expired: 'Too late to undo that',
  no_room: 'Every other screen is pinned',
};
