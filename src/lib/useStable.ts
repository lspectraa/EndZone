import { useCallback, useRef } from 'react';

/**
 * The same function on every render; it runs the newest `fn`. The app renders once a second, and a
 * card only skips that when its handlers are the ones it had (ez-039). For handlers: a function that
 * is called while rendering would not make the card draw again when its answer changes.
 */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

/** The same fields with the same values, one level down. */
export function shallowEqual<T extends object>(a: T, b: T): boolean {
  if (a === b) return true;
  const names = Object.keys(a) as (keyof T)[];
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.hasOwn(b, name) && Object.is(a[name], b[name]))
  );
}

/** The object from the last render while this one has the same fields. */
export function useSame<T extends object>(value: T): T {
  const last = useRef(value);
  if (!shallowEqual(last.current, value)) last.current = value;
  return last.current;
}

/**
 * The list from the last render while this one has the same items in the same order. When it has not,
 * the items that did stay are still the objects they were.
 */
export function useSameList<T>(list: readonly T[], same: (a: T, b: T) => boolean = Object.is): readonly T[] {
  const last = useRef(list);
  const before = last.current;
  if (before !== list) {
    const kept = list.map((item, i) => {
      const old = before[i];
      return i < before.length && same(old as T, item) ? (old as T) : item;
    });
    if (kept.length !== before.length || kept.some((item, i) => item !== before[i])) last.current = kept;
  }
  return last.current;
}
