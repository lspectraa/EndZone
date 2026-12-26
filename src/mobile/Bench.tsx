import { Fragment } from 'react';
import { MarqueeArt } from '../components/live/MarqueeArt';
import { PHONE_BENCH } from '../lib/thumb/sizes';
import type { SlotGuard, SlotsView, UiSnapshot } from '../types';
import { SectionHead } from './chrome';
import type { BenchRow } from './lib/bench';
import { guardOf } from './lib/tileSlots';
import { gameFor, reasonFor, scoreLine, statusLine, tileName } from './lib/view';
import { Icon } from './parts';

/**
 * The games that wait off screen (ez-033), beside or under the wall. Each says what it is doing once
 * and has one button, which puts it on: the core gives it a free screen, or the weakest game's.
 */
export function Bench({
  rows,
  now,
  onSwapIn,
  onEdit,
}: {
  rows: BenchRow[];
  now: number;
  onSwapIn: (tile: number) => void;
  /** Every game, with or without a stream (the Add a game sheet). */
  onEdit: () => void;
}) {
  return (
    <section className="m-bench" aria-labelledby="m-bench-h">
      <SectionHead
        id="m-bench-h"
        title={rows.length > 0 ? `Bench · ${rows.length} ${rows.length === 1 ? 'tile' : 'tiles'}` : 'Bench'}
        action={{ label: 'Edit', name: 'Edit the bench: add a game', onClick: onEdit }}
      />
      {rows.length === 0 ? (
        <p className="m-empty">Every stream is on screen.</p>
      ) : (
        <ul>
          {rows.map((r) => (
            <li key={r.tile.index} className="m-brow">
              {r.game ? (
                <MarqueeArt
                  phone
                  chrome={false}
                  game={r.game}
                  width={PHONE_BENCH.w}
                  height={PHONE_BENCH.h}
                  now={now}
                />
              ) : (
                <span className="m-brow-plain" aria-hidden="true">
                  <Icon name="watch" />
                </span>
              )}
              <span className="m-brow-t">
                <b>
                  {r.game && !r.game.fightCard ? (
                    <>
                      {r.game.away.abbr} <i>–</i> {r.game.home.abbr}
                    </>
                  ) : (
                    r.name
                  )}
                </b>
                <small className={r.game?.fightCard ? 'names' : undefined}>
                  {r.line.split(' · ').map((part, i, all) => (
                    <Fragment key={part}>
                      <span>{i < all.length - 1 ? `${part} ·` : part}</span>{' '}
                    </Fragment>
                  ))}
                </small>
                {r.tag && <em>{r.tag}</em>}
              </span>
              <button
                type="button"
                className={`m-slant${r.back ? ' pri' : ''}`}
                aria-label={`${r.back ? 'Put back' : 'Swap in'} ${r.name}, tile ${r.tile.index + 1}`}
                onClick={() => onSwapIn(r.tile.index)}
              >
                {r.back ? 'Put back' : 'Swap in'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Why the director leaves a tile on screen, in a word or two. */
const GUARD_TEXT: Partial<Record<SlotGuard, string>> = {
  pinned: 'Pinned',
  break: 'Break grace',
  returning: 'Just back',
  kept: 'Kept',
};

export interface RowActions {
  onMenu: (tile: number) => void;
  onKeep: (tile: number) => void;
  onSwapLive: (tile: number) => void;
  onListen: (tile: number) => void;
}

/** The games on screen, one line each: what the director says, the sound and the tile menu. */
export function OnScreenRows({
  order,
  main,
  snap,
  slots,
  listening,
  a,
}: {
  order: number[];
  /** The big game, if one is: its final card on the picture already has the buttons for a final. */
  main: number | null;
  snap: UiSnapshot;
  slots: SlotsView | null;
  listening: number | null;
  a: RowActions;
}) {
  return (
    <section className="m-onscreen" aria-labelledby="m-onscreen-h">
      <SectionHead id="m-onscreen-h" title={`On screen · ${order.length}`} />
      <ol className="m-grows" aria-label="On screen">
        {order.map((i) => {
          const t = snap.tiles.find((x) => x.index === i);
          if (!t) return null;
          const g = gameFor(snap, t);
          const on = listening === i;
          const fin = t.brk.state === 'final';
          const why = fin ? '' : reasonFor(snap, i);
          const guard = guardOf(slots, i);
          return (
            <li key={i} className={t.featured ? 'pgm' : undefined}>
              <span className="n">{i + 1}</span>
              <span className="m-grows-t">
                <b className="m-mu">{g ? scoreLine(g) : tileName(t, g)}</b>
                <span className="m-st">{statusLine(g, t, snap.now)}</span>
                {why || (guard && GUARD_TEXT[guard]) ? (
                  <span className="m-scoreline">
                    {why && <span className="m-why">{why}</span>}
                    {guard && GUARD_TEXT[guard] && <span className="m-tag ghost">{GUARD_TEXT[guard]}</span>}
                  </span>
                ) : null}
                {fin && i !== main && (
                  <span className="m-grows-fin">
                    {!t.kept && (
                      <button type="button" className="m-btn xs pri" onClick={() => a.onKeep(i)}>
                        Keep watching
                      </button>
                    )}
                    <button type="button" className="m-btn xs" onClick={() => a.onSwapLive(i)}>
                      Swap in live
                    </button>
                  </span>
                )}
              </span>
              <button
                type="button"
                className={`m-ib${on ? ' on' : ''}`}
                aria-pressed={on}
                aria-label={on ? `Hearing tile ${i + 1}` : `Listen to tile ${i + 1}`}
                onClick={() => a.onListen(i)}
              >
                <Icon name={on && !t.brk.muted ? 'speaker' : 'muted'} />
              </button>
              <button
                type="button"
                className="m-ib bare"
                aria-label={`More for tile ${i + 1}, ${tileName(t, g)}`}
                onClick={() => a.onMenu(i)}
              >
                <Icon name="kebab" />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
