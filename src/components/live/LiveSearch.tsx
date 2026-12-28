import { useEffect, useRef, type KeyboardEvent } from 'react';
import { isTextEntry } from '../../lib/input/focusNav';
import { KEY } from '../../lib/keyShortcuts';
import { LIVE_SEARCH } from '../../lib/liveFilters';

/** Search box for today's games. `/` focuses it; Escape clears and leaves. */
export function LiveSearch({
  query,
  onQuery,
  className,
}: {
  query: string;
  onQuery: (next: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== '/' || isTextEntry(e.target instanceof Element ? e.target : null)) return;
      // Settings, setup and dialogs sit over Live; `/` stays theirs while they are open.
      if (document.querySelector('.set-screen, [role="dialog"]')) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape') return;
    // A non-empty query is this field's: controller B must not also run goBack (ez-062).
    if (query) {
      e.preventDefault();
      e.stopPropagation();
      onQuery('');
    }
    ref.current?.blur();
  };

  return (
    <label className={className ?? 'live-search'}>
      <span className="sr-only">{LIVE_SEARCH.label}</span>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M7 2.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6zM10.6 10.6l3.2 3.2" />
      </svg>
      <input
        ref={ref}
        type="search"
        value={query}
        placeholder={LIVE_SEARCH.placeholder}
        aria-label={LIVE_SEARCH.label}
        aria-keyshortcuts={KEY.search}
        autoComplete="off"
        enterKeyHint="search"
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={onSearchKey}
      />
    </label>
  );
}
