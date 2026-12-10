import { useEffect, useState } from 'react';

const QUERY = '(orientation: landscape)';

function landscapeNow(): boolean {
  if (typeof matchMedia !== 'function') return false;
  try {
    return matchMedia(QUERY).matches;
  } catch {
    return false;
  }
}

/** True while the phone is held sideways. Updates when the device rotates. */
export function useLandscape(): boolean {
  const [on, setOn] = useState(landscapeNow);
  useEffect(() => {
    const apply = () => setOn(landscapeNow());
    let mq: MediaQueryList | null = null;
    try {
      if (typeof matchMedia === 'function') mq = matchMedia(QUERY);
    } catch {
      mq = null;
    }
    apply();
    mq?.addEventListener('change', apply);
    // Some webviews resize the page without delivering the media-query event.
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    return () => {
      mq?.removeEventListener('change', apply);
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
    };
  }, []);
  return on;
}
