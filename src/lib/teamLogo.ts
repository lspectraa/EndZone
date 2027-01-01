/** Up to four letters for a team monogram: the team's own abbreviation, letters and digits only. */
export function monogram(abbr: string): string {
  const clean = abbr.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return clean.slice(0, clean.length > 4 ? 3 : 4) || '?';
}

/** Red, green and blue, 0–255. Null for anything that isn't plain hex. */
function channels(hex: string): number[] | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m || !m[1]) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function luminance(rgb: readonly number[]): number {
  const ch = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/**
 * Monogram letters on a team colour: `dark` when dark ink reads better than white on it (WCAG
 * contrast), else `light`. Colours that aren't plain hex (theme variables) keep white.
 */
export function monogramInk(color: string): 'dark' | 'light' {
  const rgb = channels(color);
  if (!rgb) return 'light';
  const l = luminance(rgb);
  const onWhite = 1.05 / (l + 0.05);
  const onDark = (l + 0.05) / 0.05;
  return onDark > onWhite ? 'dark' : 'light';
}

/** The lightest colour white text is readable on (WCAG AA, 4.5 : 1). */
const SLAB_LUMINANCE = 1.05 / 4.5 - 0.05;

/**
 * A team colour as the ground for white text (the scorebug's bar, ez-083). Most are dark enough and stay
 * as they are; a light one is darkened, in its own hue, only as far as the text needs.
 */
export function slabColor(color: string): string {
  const rgb = channels(color);
  if (!rgb || luminance(rgb) <= SLAB_LUMINANCE) return color;
  let keep = 100;
  const at = () => rgb.map((c) => Math.floor((c * keep) / 100));
  while (luminance(at()) > SLAB_LUMINANCE) keep -= 1;
  return `#${at()
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`;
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
