import type { Bridge } from '../../bridge';
import { sportLabel } from '../../lib/format';
import { attribution, localImage, sportGlyph } from '../../lib/newsFormat';
import { useNewsItem } from '../../lib/useNews';
import { Dialog } from '../Dialog';
import { BACK } from '../../lib/backStack';

interface Props {
  id: string;
  bridge: Bridge;
  onClose: () => void;
  onWatch: (gameId: string) => void;
  openNews: (id: string) => void;
  /** The phone sheet already provides the dialog. */
  embedded?: boolean;
}

/** Summary of one headline. Text only; the article opens in the browser by id. */
export function NewsSummary({ id, bridge, onClose, onWatch, openNews, embedded = false }: Props) {
  const item = useNewsItem(bridge, id);
  const categories = item?.categories.slice(0, 3) ?? [];
  const body = (
    <>
      <h2 id="news-summary-title">{item?.headline ?? 'Story'}</h2>
      {item == null ? (
        <p role="status">Loading story</p>
      ) : (
        <>
          {localImage(item.image) ? (
            <img
              className="news-hero"
              src={localImage(item.image) ?? undefined}
              alt=""
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="news-glyph" aria-hidden="true">
              {sportGlyph(item.sport)}
            </div>
          )}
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
          {item.teams.length > 0 && (
            <ul className="news-teams" role="list">
              {item.teams.map((team) => (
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
                <button type="button" className="fbtn sm" onClick={() => onWatch(item.gameId as string)}>
                  Watch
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
