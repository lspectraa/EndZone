/** Up to four letters for a team monogram: the team's own abbreviation, letters and digits only. */
export function monogram(abbr: string): string {
  const clean = abbr.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return clean.slice(0, clean.length > 4 ? 3 : 4) || '?';
}

/** A logo from the shell's local cache: `ezlogo://localhost/<key>` (`http://ezlogo.localhost/<key>` on Windows). */
const CACHED = /^(?:ezlogo:\/\/localhost|http:\/\/ezlogo\.localhost)\/[0-9a-f]{32}$/;
/** An inline raster image (the browser demo's generated placeholder logos). */
const INLINE = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

/**
 * A logo address the webview may load, or null. Team logos come from the data feeds, but the
 * shell downloads them once and hands the UI a local cache URL, so remote hosts are never loaded
 * (the CSP only allows the local scheme). Anything else is ignored and the monogram shows.
 */
export function safeLogoSrc(src: string | null | undefined): string | null {
  if (!src) return null;
  return CACHED.test(src) || INLINE.test(src) ? src : null;
}
