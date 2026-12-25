import { useLayoutEffect, useRef } from 'react';
import type { GameView, LinearChannel } from '../../types';
import { CHANNEL_CARD, CHANNEL_SCHEDULE_SOURCE } from '../../lib/liveConfig';
import { channelKey, channelStatus, nowNext, type ChannelStatus } from '../../lib/channels';
import { CloseIcon, DetailsIcon, GridIcon, PinOutlineIcon, PlayIcon, UnpinIcon } from '../icons';
import { useItemMenu, type MenuItem } from '../useItemMenu';
import { matchName } from './bits';
import { ChannelCard } from './ChannelCard';

export interface ChannelRow {
  channel: LinearChannel;
  key: string;
  status: ChannelStatus;
  now?: GameView;
  next?: GameView;
}

/** Pinned first. Sport and conference drop channels that carry no game in the slate. */
export function channelRows(
  channels: readonly LinearChannel[],
  slate: readonly GameView[],
  status: 'all' | 'live' | 'later' | 'final',
  narrowed: boolean,
  pinned: readonly string[],
  pinnedOnly: boolean,
): ChannelRow[] {
  if (status === 'final') return [];
  const pin = new Set(pinned);
  const rows = channels
    .map((channel) => ({
      channel,
      key: channelKey(channel),
      status: channelStatus(channel, slate),
      ...nowNext(channel, slate),
    }))
    .filter((row) => {
      if (pinnedOnly && !pin.has(row.key)) return false;
      if (narrowed && row.status === 'unknown') return false;
      if (status === 'live') return row.status === 'live';
      if (status === 'later') return row.status === 'later';
      return true;
    });
  return rows.sort((a, b) => Number(pin.has(b.key)) - Number(pin.has(a.key)));
}

/** Two-row sideways channel grid. Pinning keeps the scroll position. */
export function ChannelGrid({
  rows,
  pinned,
  pinnedOnly,
  pendingId,
  finalEmpty,
  inGrid,
  onPin,
  onPinnedOnly,
  onWatch,
  onMultiview,
  onOpen,
}: {
  rows: readonly ChannelRow[];
  pinned: readonly string[];
  pinnedOnly: boolean;
  pendingId: string | null;
  /** The Final chip: channels have no "what's on" then. */
  finalEmpty: boolean;
  /** It plays on a multiview tile. */
  inGrid?: (channel: LinearChannel) => boolean;
  onPin: (key: string) => void;
  onPinnedOnly: (on: boolean) => void;
  onWatch: (channel: LinearChannel) => void;
  /** Add it to the multiview, or take it off (ez-030). */
  onMultiview?: (channel: LinearChannel) => void;
  onOpen: (game: GameView) => void;
}) {
  const scroller = useRef<HTMLUListElement>(null);
  const left = useRef(0);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = left.current;
  });
  const step = (dir: number) => {
    const el = scroller.current;
    if (!el) return;
    const rm =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: rm ? 'auto' : 'smooth' });
  };
  const pinSet = new Set(pinned);
  const menuProps = useItemMenu();
  const pin = (key: string) => {
    left.current = scroller.current?.scrollLeft ?? left.current;
    onPin(key);
  };
  /** A channel card's menu: watch, the multiview, pin, and the games it carries. */
  const channelMenu = (row: ChannelRow) => {
    const ch = row.channel;
    const held = pinSet.has(row.key);
    const items: MenuItem[] = [];
    const on = inGrid?.(ch) ?? false;
    if (pendingId == null)
      items.push({ label: CHANNEL_CARD.watch, icon: <PlayIcon />, onSelect: () => onWatch(ch) });
    if (onMultiview && (on ? pendingId !== row.key : pendingId == null))
      items.push({
        label: on ? CHANNEL_CARD.remove : CHANNEL_CARD.add,
        icon: on ? <CloseIcon /> : <GridIcon />,
        onSelect: () => onMultiview(ch),
      });
    items.push({
      label: held ? 'Unpin' : 'Pin',
      icon: held ? <UnpinIcon /> : <PinOutlineIcon />,
      onSelect: () => pin(row.key),
    });
    if (CHANNEL_SCHEDULE_SOURCE === 'games_feed') {
      for (const game of [row.now, row.next]) {
        if (game)
          items.push({
            label: `Details: ${matchName(game)}`,
            icon: <DetailsIcon />,
            onSelect: () => onOpen(game),
          });
      }
    }
    return { title: ch.name, items };
  };
  return (
    <div className="ch-wrap">
      <div className="ch-tools">
        <button
          type="button"
          className="fbtn sm pin"
          aria-pressed={pinnedOnly}
          onClick={() => onPinnedOnly(!pinnedOnly)}
        >
          Pinned only
        </button>
        <button type="button" aria-label="Scroll channels back" onClick={() => step(-1)}>
          ‹
        </button>
        <button type="button" aria-label="Scroll channels forward" onClick={() => step(1)}>
          ›
        </button>
      </div>
      {finalEmpty ? (
        <p className="card-note">Channels show what is live and next, not finals.</p>
      ) : rows.length === 0 ? (
        <p className="card-note">No channel matches.</p>
      ) : (
        <ul
          ref={scroller}
          className="ch-grid"
          role="list"
          tabIndex={0}
          aria-label="Channels, two rows, scrolls sideways"
          onScroll={() => {
            left.current = scroller.current?.scrollLeft ?? 0;
          }}
        >
          {rows.map((row) => (
            <ChannelCard
              key={row.key}
              row={row}
              pinned={pinSet.has(row.key)}
              inGrid={inGrid?.(row.channel) ?? false}
              pending={pendingId === row.key}
              busy={pendingId != null}
              menu={menuProps(() => channelMenu(row))}
              onPin={() => pin(row.key)}
              onWatch={() => onWatch(row.channel)}
              onMultiview={onMultiview && (() => onMultiview(row.channel))}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
      <div id="watch-later-slot" />
    </div>
  );
}
