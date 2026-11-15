import type { DataStatus } from '../types';
import { ageWords, mmss } from '../lib/format';

interface Props {
  status: DataStatus;
  onRetry: () => void;
  onSettings: () => void;
}

/**
 * The data-feed status line in the top bar (backlog item 6): offline, rate limited, refused key,
 * data error, no games today, streams only. Says what happened, how old the scores on screen
 * are, when EndZone tries again, and offers the recovery. Errors are announced assertively,
 * everything else politely.
 */
export function FeedStatus({ status: s, onRetry, onSettings }: Props) {
  const meta: string[] = [];
  if (s.dataAgeMs != null && s.kind !== 'no_games') meta.push(`Last update ${ageWords(s.dataAgeMs)}`);
  if (s.retryInMs != null && s.retryInMs > 0) meta.push(`retrying in ${mmss(s.retryInMs / 1000)}`);
  else if (s.retryInMs === 0 && s.kind !== 'no_games') meta.push('retrying now');
  const full = [s.title, s.message, ...meta].join(' · ');
  return (
    <div
      className={`feed-status sev-${s.severity}`}
      role={s.severity === 'error' ? 'alert' : 'status'}
      data-kind={s.kind}
      title={full}
    >
      <span className="fs-dot" aria-hidden="true" />
      <b className="fs-title">{s.title}</b>
      <span className="fs-msg">
        {s.message}
        {meta.length > 0 && <span className="fs-meta"> · {meta.join(' · ')}</span>}
      </span>
      {s.actions.includes('open_settings') && (
        <button className="btn fs-btn" onClick={onSettings}>
          Open settings
        </button>
      )}
      {s.actions.includes('retry_now') && (
        <button className="btn fs-btn" onClick={onRetry}>
          Retry now
        </button>
      )}
    </div>
  );
}
