/** Up to four letters for a team monogram: the team's own abbreviation, letters and digits only. */
export function monogram(abbr: string): string {
  const clean = abbr.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return clean.slice(0, clean.length > 4 ? 3 : 4) || '?';
}

function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m || !m[1]) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  const ch = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/**
 * Monogram letters on a team colour: `dark` when dark ink reads better than white on it (WCAG
 * contrast), else `light`. Colours that aren't plain hex (theme variables) keep white.
 */
export function monogramInk(color: string): 'dark' | 'light' {
  const l = luminance(color);
  if (l == null) return 'light';
  const onWhite = 1.05 / (l + 0.05);
  const onDark = (l + 0.05) / 0.05;
  return onDark > onWhite ? 'dark' : 'light';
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
