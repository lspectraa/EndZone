import { useRef, type ReactNode } from 'react';
import { useRowRest } from '../../lib/useRowRest';
import { useRowScroll } from '../../lib/useRowScroll';

/** One horizontal league row. Arrow keys stay inside it (`data-focus-row`). */
export function CardRow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  useRowScroll(ref);
  useRowRest(ref);
  return (
    <ul ref={ref} className="home-row" data-focus-row="cards">
      {children}
    </ul>
  );
}
