import { useEffect, useState } from 'react';

/** The system asks for reduced motion, or the preview does with `?rm=1`. */
export function usePrefersReducedMotion(): boolean {
  const query =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const forced = typeof location !== 'undefined' && new URLSearchParams(location.search).get('rm') === '1';
  const [rm, setRm] = useState<boolean>(forced || !!query?.matches);
  useEffect(() => {
    if (!query || forced) return;
    const on = () => setRm(query.matches);
    query.addEventListener?.('change', on);
    return () => query.removeEventListener?.('change', on);
  }, [query, forced]);
  return rm;
}
