import type { Bridge } from '../bridge';
import { NewsSummary } from '../components/news/NewsSummary';
import { Sheet } from './parts';

/** Bottom sheet for one headline. Back and the close control both dismiss it. */
export function NewsSheet({
  id,
  bridge,
  onClose,
  onWatch,
  openNews,
}: {
  id: string;
  bridge: Bridge;
  onClose: () => void;
  onWatch: (gameId: string) => void;
  openNews: (id: string) => void;
}) {
  return (
    <Sheet id="m-news-sheet" title="Story" kicker="News" onClose={onClose} className="m-nsheet">
      <NewsSummary embedded id={id} bridge={bridge} onClose={onClose} onWatch={onWatch} openNews={openNews} />
    </Sheet>
  );
}
