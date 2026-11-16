import type { DataStatus, EngineMode } from '../types';
import { FeedStatus } from './FeedStatus';
import { GearIcon, PlugIcon } from './icons';

interface Props {
  mode: EngineMode;
  directorOn: boolean;
  audioFollow: boolean;
  pinnedLabel: string | null;
  sourceCount: number;
  dataStatus?: DataStatus | null;
  onRetryData?: () => void;
  onDirector: () => void;
  onAudio: () => void;
  onSources: () => void;
  onSettings: () => void;
  onHome: () => void;
  onWatch: () => void;
  home: boolean;
  railOpen: boolean;
  onToggleRail: () => void;
}

export function TopBar(p: Props) {
  const pinState = p.pinnedLabel ? `Pinned: ${p.pinnedLabel}` : p.directorOn ? 'Auto' : 'Manual';
  return (
    <header className="top">
      <div className="brand">
        <span className="mark" aria-hidden="true" />
        <span className="word">EndZone</span>
        <span className="sub">local multiview</span>
      </div>
      {p.mode === 'demo' && (
        <span className="mode-chip" title="No sources or data key yet: showing a fictional demo slate">
          Demo
        </span>
      )}
      {p.dataStatus && (
        <FeedStatus status={p.dataStatus} onRetry={() => p.onRetryData?.()} onSettings={p.onSettings} />
      )}
      <div className="ctrls">
        <span className="pinstate" aria-live="polite">
          {pinState}
        </span>
        <button className="sw" role="switch" aria-checked={p.directorOn} onClick={p.onDirector}>
          <span className="knob" aria-hidden="true" />
          <span>Director</span>
          <kbd>D</kbd>
        </button>
        <button className="sw" role="switch" aria-checked={p.audioFollow} onClick={p.onAudio}>
          <span className="knob" aria-hidden="true" />
          <span>Audio follows</span>
          <kbd>A</kbd>
        </button>
        <button className="btn" aria-pressed={p.home} onClick={p.onHome}>
          On now
        </button>
        <button className="btn" aria-pressed={!p.home} onClick={p.onWatch}>
          Multiview
        </button>
        <button className="btn" aria-pressed={p.railOpen} onClick={p.onToggleRail}>
          Panel
        </button>
        <button className="btn" aria-haspopup="dialog" onClick={p.onSources}>
          <PlugIcon />
          Sources{' '}
          <span className="count" aria-label={`${p.sourceCount} sources`}>
            {p.sourceCount}
          </span>
          <kbd>S</kbd>
        </button>
        <button className="btn" aria-haspopup="dialog" onClick={p.onSettings} aria-label="Settings">
          <GearIcon />
        </button>
      </div>
    </header>
  );
}
