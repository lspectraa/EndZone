import { memo, useRef, type ComponentType } from 'react';

type Handler = (...args: unknown[]) => unknown;

const isHandler = (name: string, value: unknown): value is Handler =>
  typeof value === 'function' && /^on[A-Z]/.test(name);

/**
 * `Inner`, drawn again only when something it shows has changed (ez-039). The app renders once a second
 * and writes its `on…` handlers in place, so they are new functions every time. Here each one keeps its
 * identity and runs the newest function; every other prop is compared as `memo` does.
 *
 * So a prop called `on…` must be a handler. A function that is read while drawing needs another name.
 */
export function steady<P extends object>(Inner: ComponentType<P>): ComponentType<P> {
  const Same = memo(Inner) as unknown as ComponentType<P>;
  function Steady(props: P) {
    const latest = useRef(props);
    latest.current = props;
    const handlers = useRef<Record<string, Handler>>({});
    const kept = { ...props } as Record<string, unknown>;
    for (const name of Object.keys(kept)) {
      if (!isHandler(name, kept[name])) continue;
      kept[name] = handlers.current[name] ??= (...args) =>
        (latest.current as Record<string, Handler | undefined>)[name]?.(...args);
    }
    return <Same {...(kept as unknown as P)} />;
  }
  Steady.displayName = `Steady(${Inner.displayName ?? Inner.name})`;
  return Steady;
}
