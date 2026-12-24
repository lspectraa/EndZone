import { FOLLOW_TEXT, sameScope, type ListScope } from '../../lib/followList';
import type { ListFollow } from '../../lib/useFollowList';

/**
 * On a Recommended today list's header (ez-027): watch the list in the multiview, or, while it is
 * followed, go to the multiview and stop.
 */
export function FollowActions({
  scope,
  title,
  follow,
  onWatch,
  onGoWatch,
}: {
  scope: ListScope;
  /** The list's name on the page. */
  title: string;
  follow: ListFollow;
  onWatch: (scope: ListScope) => void;
  onGoWatch: () => void;
}) {
  if (!follow.followed || !sameScope(follow.followed.scope, scope)) {
    return (
      <button
        type="button"
        className="fbtn sm"
        aria-label={`${FOLLOW_TEXT.watch}: ${title}`}
        onClick={() => onWatch(scope)}
      >
        {FOLLOW_TEXT.watch}
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        className="fbtn sm on"
        aria-label={`${FOLLOW_TEXT.watching} ${title}, go to the multiview`}
        onClick={onGoWatch}
      >
        {FOLLOW_TEXT.watching}
      </button>
      <button
        type="button"
        className="fbtn sm"
        aria-label={`${FOLLOW_TEXT.stop} following ${title}`}
        onClick={follow.stop}
      >
        {FOLLOW_TEXT.stop}
      </button>
    </>
  );
}
