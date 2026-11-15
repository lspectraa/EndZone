import { useState } from 'react';
import type { Clip, GameView } from '../types';
import { mmss } from '../lib/format';
import { Dialog } from './Dialog';
import { PlayIcon } from './icons';

interface Props {
  clips: Clip[];
  games: GameView[];
  onOpen: (url: string) => void;
  onToast: (text: string) => void;
}

/**
 * Highlight strip: embedded player (official IFrame embed, ≥ 200×200, one player at a time)
 * or link-out. Clips are never downloaded or rehosted.
 */
export function ClipStrip({ clips, games, onOpen, onToast }: Props) {
  const [playing, setPlaying] = useState<Clip | null>(null);
  const colors = (c: Clip) => {
    const g = games.find((x) => x.id === c.gameId);
    return { ['--ca' as string]: g?.away.color ?? '#556', ['--ch' as string]: g?.home.color ?? '#889' };
  };
  const open = (c: Clip) => {
    if (c.videoId) setPlaying(c);
    else if (c.url) onOpen(c.url);
    else onToast('Placeholder clip · add clip playlists in Settings to see real highlights');
  };
  return (
    <section className="clips-sec" aria-labelledby="clips-h">
      <h2 id="clips-h">
        Highlights <span>embedded player · link-out</span>
      </h2>
      <ul className="cliprow">
        {clips.map((c) => (
          <li key={c.id}>
            <button className="clip" style={colors(c)} onClick={() => open(c)}>
              <span className="th" aria-hidden="true">
                <span className="pl">
                  <PlayIcon />
                </span>
                {c.durationSecs > 0 && <span className="du">{mmss(c.durationSecs)}</span>}
              </span>
              <span className="ct">{c.title}</span>
              <span className="cs">{c.channel}</span>
            </button>
          </li>
        ))}
      </ul>
      {playing?.videoId && (
        <Dialog labelledBy="clip-title" onClose={() => setPlaying(null)} className="center clip-player">
          <div className="panel-head">
            <h2 id="clip-title" style={{ fontSize: 18 }}>
              {playing.title}
            </h2>
            <button className="x" onClick={() => setPlaying(null)}>
              Close <kbd>Esc</kbd>
            </button>
          </div>
          <iframe
            title={playing.title}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(playing.videoId)}?autoplay=1`}
            allow="autoplay; encrypted-media; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            allowFullScreen
          />
          {playing.url && (
            <button className="btn ghost" onClick={() => onOpen(playing.url as string)}>
              Open on the video site
            </button>
          )}
        </Dialog>
      )}
    </section>
  );
}
