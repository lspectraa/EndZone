import type { Bridge } from '../../bridge';
import { beforeStart, startsText } from '../../lib/beforeStart';
import { sportLabel } from '../../lib/format';
import { attribution } from '../../lib/newsFormat';
import { teamText, useNewsArt } from '../../lib/newsArtStore';
import { useNewsItem } from '../../lib/useNews';
import type { GameView } from '../../types';
import { Dialog } from '../Dialog';
import { BACK } from '../../lib/backStack';
import { SUMMARY_THUMB } from '../../lib/thumb/newsSizes';
import { FillNewsThumb } from './NewsThumb';

interface Props {
  id: string;
  bridge: Bridge;
  /** The board: a story's game can't be watched before its scheduled start (ez-035). */
  games?: readonly GameView[];
  now?: number;
  onClose: () => void;
  onWatch: (gameId: string) => void;
  openNews: (id: string) => void;
  /** The phone sheet already provides the dialog. */
  embedded?: boolean;
}

/** Summary of one headline. Text only; the article opens in the browser by id. */
export function NewsSummary({
  id,
  bridge,
  games = [],
  now = Date.now(),
  onClose,
  onWatch,
  openNews,
  embedded = false,
}: Props) {
  const { item, problem } = useNewsItem(bridge, id);
  const art = useNewsArt();
  const categories = item?.categories.slice(0, 3) ?? [];
  const teams = (item?.teams ?? []).flatMap((team) => teamText(art, team, item?.sport ?? null) ?? []);
  const game = games.find((g) => g.id === item?.gameId);
  const early = game != null && beforeStart(game, now) ? startsText(game, now) : null;
  const body = (
    <>
      <h2 id="news-summary-title">{item?.headline ?? 'Story'}</h2>
      {item == null ? (
        <p role="status">{problem ?? 'Loading story'}</p>
      ) : (
        <>
          <FillNewsThumb story={item} width={SUMMARY_THUMB} className="news-hero" />
          <div className="news-chips">
            {item.yourTeam && <span className="news-chip">YOUR TEAM</span>}
            {item.onTile != null && <span className="news-chip">ON NOW</span>}
            {categories.map((cat) => (
              <span key={cat} className="news-chip">
                {cat}
              </span>
            ))}
          </div>
          {item.teaser && <p className="news-teaser">{item.teaser}</p>}
          {item.author && <p className="news-by">By {item.author}</p>}
          {teams.length > 0 && (
            <ul className="news-teams" role="list">
              {teams.map((team) => (
                <li key={team}>
                  {team.startsWith('ezlogo:') ? <img src={team} alt="" /> : null}
                  <span>{team.startsWith('ezlogo:') ? '' : team}</span>
                </li>
              ))}
            </ul>
          )}
          {item.sport && <p className="news-sport">{sportLabel(item.sport)}</p>}
          {item.gameId && (
            <p className="news-game">
              {item.onTile != null ? (
                <span>✓ Tile {item.onTile + 1}</span>
              ) : (
                <button
                  type="button"
                  className="fbtn sm"
                  disabled={early != null}
                  onClick={() => onWatch(item.gameId as string)}
                >
                  {early ?? 'Watch'}
                </button>
              )}
            </p>
          )}
          <div className="news-summary-actions">
            <button
              type="button"
              className="fbtn pri"
              disabled={item.url == null}
              aria-describedby={item.url == null ? 'news-nolink' : undefined}
              onClick={() => {
                openNews(item.id);
                onClose();
              }}
            >
              Open article
            </button>
            {item.url == null && (
              <p id="news-nolink" className="news-nolink">
                This story has no link
              </p>
            )}
            <button type="button" className="fbtn" onClick={onClose}>
              Close
            </button>
          </div>
          <p className="news-foot">
            Opens in your browser. EndZone shows only what the feed provides. {attribution(item)}
            {item.alsoIn.length > 0 &&
              ` Also in ${item.alsoIn.length} other ${item.alsoIn.length === 1 ? 'feed' : 'feeds'}.`}
          </p>
        </>
      )}
    </>
  );
  if (embedded) return <div className="news-summary">{body}</div>;
  return (
    <Dialog
      labelledBy="news-summary-title"
      onClose={onClose}
      className="news-summary"
      initialFocus=".news-summary-actions .fbtn"
      backLayer={BACK.overlay}
    >
      {body}
    </Dialog>
  );
}
