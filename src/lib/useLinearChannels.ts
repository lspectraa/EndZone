import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge';
import type { LinearChannel } from '../types';

function sameChannels(a: LinearChannel[], b: LinearChannel[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((ch, i) => {
    const other = b[i];
    return (
      other != null &&
      ch.id === other.id &&
      ch.manifestUrl === other.manifestUrl &&
      ch.name === other.name &&
      (ch.logo ?? null) === (other.logo ?? null)
    );
  });
}

/**
 * Linear networks from the user's saved add-ons. Empty until they save one. The catalog is
 * cached in the shell; later pulls only pick up marks once they have been downloaded, and get the
 * same array back while there is nothing new.
 * `enabled`: pull only while the list can be seen. The phone passes false off Live and in the
 * background, so no catalog walk or 4 s wake-up runs there (2026-12-12 audit E5); the last list
 * is kept. The desktop passes true.
 */
export function useLinearChannels(
  bridge: Bridge,
  savedAddons: readonly { url: string }[],
  enabled: boolean,
): LinearChannel[] {
  const [channels, setChannels] = useState<LinearChannel[]>([]);
  const addonKey = savedAddons.map((a) => a.url).join('\n');
  useEffect(() => {
    if (addonKey === '') {
      setChannels([]);
      return;
    }
    if (!enabled) return;
    let stop = false;
    const pull = () => {
      void bridge
        .listLinearChannels()
        .then((list) => {
          if (stop) return;
          setChannels((cur) => (sameChannels(cur, list) ? cur : list));
        })
        .catch(() => undefined);
    };
    pull();
    const id = window.setInterval(pull, 4000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [bridge, addonKey, enabled]);
  return channels;
}
