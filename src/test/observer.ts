import { vi } from 'vitest';

export interface Watching {
  options: IntersectionObserverInit | undefined;
  seen: Set<Element>;
  /** The browser calling back. */
  notify: () => void;
  stopped: boolean;
}

/** A stand-in for IntersectionObserver, which jsdom does not have. Lists every one that is made. */
export function stubObserver(): Watching[] {
  const made: Watching[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly at: Watching;
      constructor(notify: () => void, options?: IntersectionObserverInit) {
        this.at = { options, seen: new Set(), notify, stopped: false };
        made.push(this.at);
      }
      observe(el: Element) {
        this.at.seen.add(el);
      }
      unobserve(el: Element) {
        this.at.seen.delete(el);
      }
      disconnect() {
        this.at.seen.clear();
        this.at.stopped = true;
      }
    },
  );
  return made;
}
