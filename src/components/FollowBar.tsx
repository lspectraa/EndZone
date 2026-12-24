import { useEffect, useRef } from 'react';
import { FOLLOW_TEXT, type ListScope } from '../lib/followList';
import { KEY } from '../lib/keyShortcuts';
import type { ListFollow } from '../lib/useFollowList';
import { ListMenu } from './ListMenu';

/** The line over the multiview while it follows a Recommended today list (ez-027). */
export function FollowBar({
  follow,
  open,
  onMenu,
  onPick,
}: {
  follow: ListFollow;
  /** The list picker is open under the bar. */
  open: boolean;
  onMenu: (open: boolean) => void;
  onPick: (scope: ListScope | null) => void;
}) {
  const bar = useRef<HTMLElement>(null);
  const close = useRef(onMenu);
  close.current = onMenu;
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node && bar.current?.contains(e.target))) close.current(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const { followed } = follow;
  return (
    <section ref={bar} className="followbar" aria-label={FOLLOW_TEXT.title}>
      {followed ? (
        <>
          <span className="fw-k">{FOLLOW_TEXT.kicker}</span>
          <b className="fw-n">{followed.label}</b>
          <span className="fw-s">{followed.status}</span>
        </>
      ) : (
        <b className="fw-n">{FOLLOW_TEXT.none}</b>
      )}
      <span className="fw-a">
        <button
          type="button"
          className="fbtn sm"
          aria-expanded={open}
          aria-controls="listmenu"
          aria-haspopup="dialog"
          aria-keyshortcuts={KEY.list}
          onClick={() => onMenu(!open)}
        >
          {followed ? FOLLOW_TEXT.switch : FOLLOW_TEXT.choose}
        </button>
        {followed && (
          <button
            type="button"
            className="fbtn sm"
            aria-label={`${FOLLOW_TEXT.stop} following ${followed.label}`}
            onClick={follow.stop}
          >
            {FOLLOW_TEXT.stop}
          </button>
        )}
        {open && <ListMenu choices={follow.choices()} followed={followed?.scope ?? null} onPick={onPick} />}
      </span>
    </section>
  );
}
