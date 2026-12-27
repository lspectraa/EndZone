import { useEffect, useLayoutEffect, useRef } from 'react';
import { FOLLOW_TEXT, type ListScope } from '../lib/followList';
import { KEY } from '../lib/keyShortcuts';
import type { ListFollow } from '../lib/useFollowList';
import { ListMenu } from './ListMenu';

/**
 * The Recommended today list the multiview follows (ez-027), at the top of the side panel, so nothing
 * sits over the grid for it (ez-031). The picker opens in the panel too, not over the video.
 */
export function FollowPanel({
  follow,
  open,
  onMenu,
  onPick,
}: {
  follow: ListFollow;
  /** The list picker is open under the buttons. */
  open: boolean;
  onMenu: (open: boolean) => void;
  onPick: (scope: ListScope | null) => void;
}) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onMenu);
  close.current = onMenu;
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node && box.current?.contains(e.target))) close.current(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  // Stop takes this section away with the button that has focus. The panel's next control gets it, so
  // the arrows go on from here and not from the top of the window.
  useLayoutEffect(() => {
    const section = box.current;
    const panel = section?.closest('.rail');
    return () => {
      if (!panel || !section?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (!panel.isConnected || document.activeElement !== document.body) return;
        const next = panel.querySelector<HTMLElement>('button') ?? document.getElementById('stage');
        next?.focus();
      });
    };
  }, []);
  const { followed } = follow;
  return (
    <section ref={box} className="rail-list" aria-label={FOLLOW_TEXT.title}>
      <h2>
        <b>{FOLLOW_TEXT.title}</b> <span>{followed ? FOLLOW_TEXT.kicker : FOLLOW_TEXT.none}</span>
      </h2>
      <div className="rl-b">
        {followed && (
          <>
            <b className="rl-n">{followed.label}</b>
            <p className="rl-s">{followed.status}</p>
          </>
        )}
        <div className="rl-a">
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
        </div>
        {open && <ListMenu choices={follow.choices()} followed={followed?.scope ?? null} onPick={onPick} />}
      </div>
    </section>
  );
}
