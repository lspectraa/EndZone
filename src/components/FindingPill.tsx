import { SEARCH_TEXT, useStreamSearch, type TileStream } from '../lib/streamSearch';

/** A narrower tile has no room for the sentence beside the pill's ring. */
const LONG_TEXT_MIN_W = 220;

/**
 * The note on a tile that is finding, loading or reconnecting its stream (ez-084): a small pill, in the
 * corner while the picture moves and in the middle while there is none or it stands still. `corner` is
 * false when something else is at the bottom of the tile; the note is in the middle then. It takes no
 * clicks and no focus. It watches the picture itself, so the tile around it is not drawn again each time
 * the note changes.
 */
export function FindingPill({
  stream,
  tile,
  width,
  corner,
}: {
  stream: TileStream;
  tile: number;
  /** The tile's width in px, once it is known. */
  width: number | null | undefined;
  corner: boolean;
}) {
  const search = useStreamSearch(stream);
  const text = search && SEARCH_TEXT[search.phase];
  return (
    <>
      {/* Always there: a screen reader announces what changes in a region it already knows. */}
      <div className="sr-only" role="status">
        {text && `Tile ${tile + 1}: ${text.long}`}
      </div>
      {text && (
        <div className="finding" data-at={search.moving && corner ? 'corner' : 'mid'} aria-hidden="true">
          <i />
          <b>{width != null && width < LONG_TEXT_MIN_W ? text.short : text.long}</b>
        </div>
      )}
    </>
  );
}
