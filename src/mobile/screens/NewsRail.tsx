import { ChipRail, RailChip } from '../chrome';
import { NEWS_LISTS, type NewsList } from '../lib/news';

const LISTS = Object.keys(NEWS_LISTS) as NewsList[];

/** The one rail of News and of Manage feeds (ez-033): the lists of stories and clips, then the feeds. */
export function NewsRail({
  list,
  clips,
  onList,
  onFeeds,
}: {
  /** The list on the page. Null: this is Manage feeds. */
  list: NewsList | null;
  /** There is a clips list. Without a clip channel there is not, as on Live. */
  clips: boolean;
  onList: (list: NewsList) => void;
  onFeeds?: () => void;
}) {
  return (
    <ChipRail label="News pages">
      <span role="group" aria-label="Show">
        {LISTS.filter((id) => id !== 'clips' || clips).map((id) => (
          <RailChip key={id} on={list === id} onClick={() => onList(id)}>
            {NEWS_LISTS[id]}
          </RailChip>
        ))}
        <RailChip on={list == null} onClick={() => onFeeds?.()}>
          Feeds
        </RailChip>
      </span>
    </ChipRail>
  );
}
