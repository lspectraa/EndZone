import type { CSSProperties, KeyboardEvent } from 'react';
import type { GameView, LinearChannel } from '../../types';
import { channelLight, familyOf, normalizeNet } from '../../lib/channels';
import { PAD_PIN, padSkip } from '../../lib/input/focusNav';
import { CHANNEL_CARD, CHANNEL_SCHEDULE_SOURCE } from '../../lib/liveConfig';
import { CheckIcon, GridIcon, PinIcon, PinOutlineIcon, PlayIcon } from '../icons';
import { TeamLogo } from '../TeamLogo';
import type { ItemMenuProps } from '../useItemMenu';
import { channelAbbr, matchName } from './bits';
import type { ChannelRow } from './ChannelGrid';

/** The crest's box; the stylesheet draws it at its real size. */
const CREST = 46;

/** The channel's network logo from the shell's cache, or its monogram while it has none. */
function Crest({ channel }: { channel: LinearChannel }) {
  const abbr = channelAbbr(channel.name);
  return (
    <span className="ch-crest" data-len={abbr.length}>
      <TeamLogo team={{ abbr, color: 'transparent', logo: channel.logo }} size={CREST} sticker />
    </span>
  );
}

function GameLine({ game, on, onOpen }: { game: GameView; on: boolean; onOpen: (game: GameView) => void }) {
  const name = matchName(game);
  return (
    <button type="button" className="ch-game" title={name} onClick={() => onOpen(game)}>
      <b className={on ? 'is-live' : 'is-next'}>{on ? CHANNEL_CARD.live : CHANNEL_CARD.next}</b>{' '}
      <span className="ch-match">{name}</span>
      <svg className="ch-chev" viewBox="0 0 8 12" aria-hidden="true">
        <path d="M1.5 1.5L6 6l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    </button>
  );
}

const Quiet = ({ text }: { text: string }) => <span className="ch-empty">{text}</span>;

/** What is on: the game now and the next one; the phone has room for one of them. */
function Schedule({
  row,
  phone,
  onOpen,
}: {
  row: ChannelRow;
  phone: boolean;
  onOpen: (game: GameView) => void;
}) {
  const now = row.now ? <GameLine game={row.now} on onOpen={onOpen} /> : null;
  const next = row.next ? <GameLine game={row.next} on={false} onOpen={onOpen} /> : null;
  return (
    <div className="ch-bay">
      {phone ? (
        (now ??
        next ?? <Quiet text={row.status === 'none' ? CHANNEL_CARD.noneToday : CHANNEL_CARD.unknown} />)
      ) : (
        <>
          {now ?? <Quiet text={CHANNEL_CARD.idle} />}
          {next ?? <Quiet text={CHANNEL_CARD.noNext} />}
        </>
      )}
    </div>
  );
}

/**
 * One channel, drawn as a control-room monitor (ez-030): a tally light, the crest and the callsign,
 * what is on, then Multiview and Watch. The desktop's card is one stop, like a game card: Enter or A
 * watches it, and its menu has the rest. The phone's has no focus of its own and one schedule line.
 *
 * A network is on all day, so nothing here waits for a game's start. The shell refuses a listing
 * that is really a game before its start, for Watch and Multiview alike (ez-035).
 */
export function ChannelCard({
  row,
  pinned,
  inGrid,
  pending,
  busy,
  phone = false,
  menu,
  onPin,
  onWatch,
  onMultiview,
  onOpen,
}: {
  row: ChannelRow;
  pinned: boolean;
  /** It plays on a multiview tile (the phone: on one of its screens). */
  inGrid: boolean;
  /** Its stream is being looked up. */
  pending: boolean;
  /** A stream is being looked up, this one or another: one at a time. */
  busy: boolean;
  phone?: boolean;
  menu?: ItemMenuProps;
  onPin: () => void;
  onWatch: () => void;
  /** Add it to the multiview, or take it off. Omitted: no such button. */
  onMultiview?: () => void;
  onOpen: (game: GameView) => void;
}) {
  const { name } = row.channel;
  const scheduled = CHANNEL_SCHEDULE_SOURCE === 'games_feed';
  const live = row.status === 'live';
  const light = channelLight(name);
  const family = familyOf(row.channel);
  const cls = [
    'ch-card',
    phone ? 'is-phone' : '',
    scheduled ? '' : 'is-bare',
    live ? '' : 'is-idle',
    pinned ? 'is-pinned' : '',
    pending ? 'is-pending' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    menu?.onKeyDown?.(e);
    if (e.defaultPrevented || e.target !== e.currentTarget) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (!busy) onWatch();
  };
  const stop = phone ? {} : { tabIndex: 0, 'data-focus-card': '', 'aria-label': name, ...menu, onKeyDown };
  const finding = phone ? '…' : CHANNEL_CARD.finding;
  return (
    <li
      className={cls}
      style={{ ['--ch-hue' as string]: light.hue, ['--ch-sat' as string]: `${light.sat}%` } as CSSProperties}
      {...stop}
    >
      <div className="ch-head">
        {/* The schedule says the same in words. */}
        {scheduled ? (
          <span className="ch-state" aria-hidden="true">
            <i className="ch-tally" />
            <span className="ch-pill">
              <span>{live ? CHANNEL_CARD.live : CHANNEL_CARD.idle}</span>
            </span>
          </span>
        ) : null}
        <button
          type="button"
          className={phone ? `m-ib ch-pin${pinned ? ' on' : ''}` : 'fbtn sm pin icon ch-pin'}
          {...padSkip}
          {...{ [PAD_PIN]: '' }}
          aria-pressed={pinned}
          aria-label={`${pinned ? 'Unpin' : 'Pin'} ${name}`}
          onClick={onPin}
        >
          {pinned ? <PinIcon /> : <PinOutlineIcon />}
        </button>
      </div>
      <div className="ch-sign">
        <Crest channel={row.channel} />
        <span className="ch-call">
          <b title={name} data-fit={phone ? '0' : undefined}>
            {name}
          </b>
          {normalizeNet(family) === normalizeNet(name) ? null : <small>{family}</small>}
        </span>
      </div>
      {scheduled ? <Schedule row={row} phone={phone} onOpen={onOpen} /> : null}
      <div className="ch-acts">
        {onMultiview ? (
          <button
            type="button"
            className={`${phone ? 'm-btn xs' : 'fbtn sm'} ch-mv${inGrid ? ' is-in' : ''}`}
            aria-label={
              inGrid
                ? `${CHANNEL_CARD.inGrid}: remove ${name} from Multiview`
                : `Add ${name} to ${CHANNEL_CARD.multiview}`
            }
            disabled={pending || (busy && !inGrid)}
            onClick={onMultiview}
          >
            {inGrid ? <CheckIcon /> : <GridIcon />}
            {phone ? null : <span>{inGrid ? CHANNEL_CARD.inGrid : CHANNEL_CARD.multiview}</span>}
          </button>
        ) : null}
        <button
          type="button"
          className={`${phone ? 'm-btn xs' : 'fbtn sm'} pri ch-watch`}
          aria-label={
            pending
              ? `${phone ? 'Finding' : 'Finding a stream for'} ${name}`
              : `${CHANNEL_CARD.watch} ${name}`
          }
          disabled={busy}
          onClick={onWatch}
        >
          {pending ? null : <PlayIcon />}
          <span>{pending ? finding : CHANNEL_CARD.watch}</span>
        </button>
      </div>
      {phone ? null : (
        <p className="ch-hints" aria-hidden="true">
          {CHANNEL_CARD.hints.map((hint) => (
            <span key={hint}>{hint}</span>
          ))}
        </p>
      )}
    </li>
  );
}
