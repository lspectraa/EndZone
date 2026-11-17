/** Up to four letters for a team monogram: the team's own abbreviation, letters and digits only. */
export function monogram(abbr: string): string {
  const clean = abbr.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return clean.slice(0, clean.length > 4 ? 3 : 4) || '?';
}

/** An https image address, or null. Anything else is ignored and the monogram shows. */
export function safeLogoSrc(src: string | null | undefined): string | null {
  if (!src) return null;
  try {
    const u = new URL(src);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
