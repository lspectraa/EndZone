import { useEffect, useState, type RefObject } from 'react';
import type { Size } from './scorebar';

/**
 * The size of the picture a tile plays, from the `<video>` or `<canvas>` its player put inside `host`
 * (ez-083). Null until the stream has told, for a new player, and for a tile whose picture the app does not
 * draw (a provider window, an embed).
 */
export function usePictureSize(host: RefObject<HTMLElement | null>): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let seen: HTMLVideoElement | HTMLCanvasElement | null = null;
    const take = (w: number, h: number) =>
      setSize((was) => (w > 0 && h > 0 ? (was?.w === w && was.h === h ? was : { w, h }) : null));
    // A canvas is redrawn at the size of its box, and has a made-up size until the first time.
    const ro =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (seen instanceof HTMLCanvasElement) take(seen.width, seen.height);
          });
    const read = () => {
      const media = el.querySelector<HTMLVideoElement | HTMLCanvasElement>('video, canvas');
      if (media !== seen) {
        seen = media;
        ro?.disconnect();
        if (media instanceof HTMLCanvasElement) ro?.observe(media);
        setSize(null);
      }
      // The same stream that loads again (a reload after a freeze) keeps the size it had.
      if (media instanceof HTMLVideoElement && media.videoWidth > 0)
        take(media.videoWidth, media.videoHeight);
    };
    read();
    // Neither event bubbles, but both can be caught on the way down.
    el.addEventListener('loadedmetadata', read, true);
    el.addEventListener('resize', read, true);
    // A player puts its element in and takes it out again.
    const mo = new MutationObserver(read);
    mo.observe(el, { childList: true });
    return () => {
      el.removeEventListener('loadedmetadata', read, true);
      el.removeEventListener('resize', read, true);
      mo.disconnect();
      ro?.disconnect();
    };
  }, [host]);
  return size;
}
