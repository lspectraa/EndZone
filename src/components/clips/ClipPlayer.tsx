import { useState } from 'react';
import { BACK } from '../../lib/backStack';
import { useClipPlayer, useOnline } from '../../lib/clipPlayer';
import {
  CLIP_FAILURE_TEXT,
  CLIP_TEXT,
  clipBlocked,
  clipEmbedUrl,
  clipLength,
  clipLine,
  clipOutsideUrl,
  type OpenClip,
} from '../../lib/clips';
import { Dialog } from '../Dialog';

interface Props {
  open: OpenClip;
  /** Demo mode: its clips have no video behind them. */
  demo: boolean;
  /** The app's volume and mute; the clip follows them. */
  volume: number;
  muted: boolean;
  now: number;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Open the clip's page in the browser. */
  onOutside: (url: string) => void;
  /** Settings › News & clips. */
  onSettings: () => void;
  /** The phone sheet already provides the dialog, its title and a close button. */
  embedded?: boolean;
}

/**
 * Plays one clip in the official YouTube embed, with a way out to the browser at all times and
 * instead of the player whenever it can't play. The app's own Pause and Previous/Next are there
 * because a controller can't reach the buttons inside another site's frame.
 */
export function ClipPlayer({
  open,
  demo,
  volume,
  muted,
  now,
  onSelect,
  onClose,
  onOutside,
  onSettings,
  embedded = false,
}: Props) {
  const [tries, setTries] = useState(0);
  const online = useOnline();
  const at = Math.max(
    0,
    open.clips.findIndex((c) => c.id === open.id),
  );
  const clip = open.clips[at];
  const playKey = `${clip?.id ?? ''}#${tries}`;
  // The mute a clip starts with. A later change goes to the player, not into the address, which
  // would load the clip again.
  const [start, setStart] = useState({ key: playKey, muted });
  if (start.key !== playKey) setStart({ key: playKey, muted });

  // Once the player has answered, a lost connection is its own to report: a loaded clip plays on.
  const [heard, setHeard] = useState<string | null>(null);
  const blocked = clip ? clipBlocked(clip, demo, online || heard === playKey) : 'no_video';
  const src = clip?.videoId && blocked == null ? clipEmbedUrl(clip.videoId, start.muted) : null;
  const player = useClipPlayer({
    playKey,
    active: src != null,
    volume,
    muted,
    pauseWhenHidden: embedded,
  });
  if (player.report.alive && heard !== playKey) setHeard(playKey);
  if (!clip) return null;

  const failure = blocked ?? player.report.failure;
  const outside = clipOutsideUrl(clip);
  const length = clipLength(clip.durationSecs);
  const { ready, playing } = player.report;
  const prev = open.clips[at - 1];
  const next = open.clips[at + 1];
  const many = open.clips.length > 1;
  // One button through every state of a clip that has a video, so it keeps focus when the player
  // fails or starts again. A clip with no usable video has nothing to press.
  const main =
    blocked === 'offline'
      ? { label: 'Waiting', act: null }
      : blocked != null
        ? null
        : failure != null
          ? { label: 'Try again', act: () => setTries((n) => n + 1) }
          : { label: ready ? (playing ? 'Pause' : 'Play') : 'Loading', act: ready ? player.toggle : null };

  const body = (
    <>
      {embedded ? (
        <p className="clip-name">{clip.title}</p>
      ) : (
        <div className="clip-head">
          <h2 id="clip-player-title">{clip.title}</h2>
          <button type="button" className="fbtn sm clip-close" onClick={onClose}>
            Close
          </button>
        </div>
      )}
      <div className="clip-frame">
        {failure == null && src != null ? (
          <>
            <p className="clip-wait">Loading the clip</p>
            <iframe
              key={playKey}
              ref={player.frame}
              title={`Clip: ${clip.title}`}
              src={src}
              onLoad={player.onLoad}
              allow={`autoplay; encrypted-media; picture-in-picture${embedded ? '' : '; fullscreen'}`}
              referrerPolicy="strict-origin-when-cross-origin"
              sandbox="allow-scripts allow-same-origin allow-presentation"
            />
          </>
        ) : (
          <div className="clip-fail" role="status">
            <b>{failure === 'offline' ? 'Waiting for a connection' : 'This clip can’t play here'}</b>
            <p>{CLIP_FAILURE_TEXT[failure ?? 'error']}</p>
          </div>
        )}
      </div>
      <p className="clip-meta">
        {[length, clipLine(clip, now), many ? `${at + 1} of ${open.clips.length}` : null]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <div className="clip-actions">
        {main ? (
          <button
            type="button"
            className="fbtn pri clip-main"
            data-clip-first=""
            aria-disabled={main.act == null || undefined}
            onClick={() => main.act?.()}
          >
            {main.label}
          </button>
        ) : null}
        {many ? (
          <>
            <button
              type="button"
              className="fbtn"
              aria-label="Previous clip"
              aria-disabled={!prev || undefined}
              onClick={() => prev && onSelect(prev.id)}
            >
              Previous
            </button>
            <button
              type="button"
              className="fbtn"
              aria-label="Next clip"
              aria-disabled={!next || undefined}
              onClick={() => next && onSelect(next.id)}
            >
              Next
            </button>
          </>
        ) : null}
        {outside ? (
          <button type="button" className="fbtn" data-clip-first="" onClick={() => onOutside(outside)}>
            {CLIP_TEXT.outside}
          </button>
        ) : null}
        {failure === 'demo' ? (
          <button type="button" className="fbtn" onClick={onSettings}>
            {CLIP_TEXT.settings}
          </button>
        ) : null}
      </div>
      {failure == null ? <p className="clip-foot">{CLIP_TEXT.foot}</p> : null}
    </>
  );
  if (embedded) return <div className="clip-body">{body}</div>;
  return (
    <Dialog
      labelledBy="clip-player-title"
      onClose={onClose}
      surface="clip-dialog"
      className="clip-body"
      initialFocus="[data-clip-first]"
      backLayer={BACK.overlay}
    >
      {body}
    </Dialog>
  );
}
