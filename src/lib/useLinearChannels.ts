import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge';
import type { LinearChannel } from '../types';

function sameChannels(a: LinearChannel[], b: LinearChannel[]): boolean {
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
 * cached in the shell; later pulls only pick up marks once they have been downloaded.
 */
export function useLinearChannels(bridge: Bridge, savedAddons: readonly { url: string }[]): LinearChannel[] {
  const [channels, setChannels] = useState<LinearChannel[]>([]);
  const addonKey = savedAddons.map((a) => a.url).join('\n');
  useEffect(() => {
    if (addonKey === '') {
      setChannels([]);
      return;
    }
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
  }, [bridge, addonKey]);
  return channels;
}
