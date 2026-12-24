import { useEffect, useRef } from 'react';
import { FOLLOW_TEXT, sameScope, type ListChoice, type ListScope } from '../lib/followList';
import { onRadioKeys } from '../lib/radioKeys';
import { KickerLine } from './Heading';

/** Which Recommended today list the multiview follows (ez-027): one of the day's lists, or none. */
export function ListMenu({
  choices,
  followed,
  onPick,
}: {
  choices: readonly ListChoice[];
  followed: ListScope | null;
  /** Null stops following. */
  onPick: (scope: ListScope | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, []);
  const row = (scope: ListScope | null, label: string, detail: string) => {
    const on = scope == null ? followed == null : followed != null && sameScope(scope, followed);
    return (
      <button
        key={label}
        type="button"
        className="qopt"
        role="radio"
        aria-checked={on}
        tabIndex={on ? 0 : -1}
        onClick={() => onPick(scope)}
      >
        <b>{label}</b>
        <small>{detail}</small>
      </button>
    );
  };
  return (
    <div className="pop fmenu" role="dialog" aria-label={FOLLOW_TEXT.title} id="listmenu" ref={box}>
      <KickerLine label={FOLLOW_TEXT.title} stat="today" decorative />
      <div role="radiogroup" aria-label={FOLLOW_TEXT.title} onKeyDown={onRadioKeys}>
        {row(null, FOLLOW_TEXT.off, FOLLOW_TEXT.offNote)}
        {choices.map((c) => row(c.scope, c.label, c.detail))}
      </div>
      <p className="pnote">{choices.length === 0 ? FOLLOW_TEXT.noLists : FOLLOW_TEXT.hint}</p>
    </div>
  );
}
