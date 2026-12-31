import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The locked look of Live (ez-067). jsdom applies no stylesheets, so its rules are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const PREFIX = "html:root[data-theme][data-cards='hybrid-cb']";
const sheets = ['slash.css', 'slashPhone.css'].map((name) => [name, read(name)] as const);
const theme = read('../theme/slash.css');
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Every `selector { … }` with its declarations. The inside of an at-rule counts, keyframes do not. */
function rules(css: string): { selector: string; body: string }[] {
  const plain = css.replace(/@keyframes [\w-]+ \{(?:[^{}]|\{[^{}]*\})*\}/g, '');
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: tidy(m[1] ?? ''),
    body: tidy(m[2] ?? ''),
  }));
}
/** The selectors of a list; commas inside brackets do not split it. */
function split(list: string): string[] {
  const out = [''];
  let depth = 0;
  for (const c of list) {
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    if (c === ',' && depth === 0) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map(tidy);
}

/** The locked tokens, then the ones the solid fallback puts in their place. */
const blocks = [...theme.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: tidy(m[1] ?? ''),
  tokens: Object.fromEntries(
    (m[2] ?? '')
      .split(';')
      .filter((d) => d.includes(':'))
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), tidy(d.slice(d.indexOf(':') + 1))]),
  ) as Record<string, string>,
}));
const [locked, solid, solidSystem] = blocks.map((b) => b.tokens);

type Rgb = [number, number, number];
/** A token's colour and how much of it there is. */
function color(value = ''): { rgb: Rgb; a: number } {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) return { rgb: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb, a: 1 };
  const [r = NaN, g = NaN, b = NaN, a = 1] = (/^rgba?\(([^)]*)\)$/.exec(value)?.[1] ?? '')
    .split(',')
    .map(Number);
  return { rgb: [r, g, b], a };
}
/** The colour on screen of one over the other. */
const over = (top: string | undefined, under: Rgb): Rgb => {
  const { rgb, a } = color(top);
  return rgb.map((v, i) => v * a + under[i]! * (1 - a)) as Rgb;
};
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(sheets)('%s', (_name, css) => {
  it('starts every rule with the prefix that outranks the sheets before it', () => {
    const all = rules(css).filter((r) => !r.selector.startsWith('@'));
    expect(all.length).toBeGreaterThan(50);
    // The background is slash.css's own element: there is nothing to outrank.
    for (const { selector } of all)
      for (const one of split(selector.replace(/^.*\{/, '')))
        expect(one.startsWith(PREFIX) || one.startsWith('.sl-bg'), one).toBe(true);
  });

  it('takes its colours and its blur from the tokens', () => {
    for (const { selector, body } of rules(css))
      for (const decl of body.split(';').map(tidy)) {
        // A mask's black is how much shows, not a colour.
        if (!decl || /^(-webkit-)?mask/.test(decl)) continue;
        expect(decl, selector).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\bblur\(/i);
      }
  });

  it('draws no texture with a filter', () => {
    for (const { selector, body } of rules(css))
      for (const decl of body.split(';').map(tidy))
        if (/^filter:/.test(decl)) expect(decl, selector).toBe('filter: none');
  });

  it('animates nothing that moves the layout, and nothing that goes on by itself', () => {
    const animated = [...css.matchAll(/@keyframes [\w-]+ \{((?:[^{}]|\{[^{}]*\})*)\}/g)].flatMap((m) =>
      [...(m[1] ?? '').matchAll(/([\w-]+):/g)].map((d) => d[1]),
    );
    const moved = [...css.matchAll(/transition(?:-property)?: ([^;]+);/g)].flatMap((m) =>
      split(m[1] ?? '').map((one) => one.split(' ')[0]),
    );
    const free = ['opacity', 'transform', 'clip-path', 'background-position', 'background-size'];
    for (const name of animated) expect(free).toContain(name);
    for (const name of moved) expect([...free, 'color', 'none']).toContain(name);
    expect(css).not.toContain('infinite');
  });

  it('only fades with reduced motion, from the system or from the app', () => {
    const from = css.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(from).toBeGreaterThan(0);
    const still = css.slice(from);
    const kinds = [...still.matchAll(/animation: ([^;]+);/g)].map((m) => m[1]);
    expect(kinds.length).toBeGreaterThanOrEqual(2);
    for (const kind of kinds) expect(kind).toBe('sl-fade var(--sl-t-still) linear backwards !important');
    // Whatever the media query stills, the app's own switch does too.
    const [media = '', app = ''] = still.split(/\n\}\n/);
    const list = (part: string) =>
      rules(part.replace('@media (prefers-reduced-motion: reduce) {', '')).flatMap((r) => split(r.selector));
    expect(list(still.slice(media.length + 3))).toEqual(
      list(media).map((s) => s.replace(PREFIX, `${PREFIX} .rm`)),
    );
    expect(app).toContain('.rm ');
  });
});

describe('the locked tokens (ez-067)', () => {
  it('has the locked shear, cut, glass and motion', () => {
    expect(locked).toMatchObject({
      '--sl-shear': '-8deg',
      '--sl-cut': '10px',
      '--sl-tray': 'rgba(10, 14, 21, 0.34)',
      '--sl-tray-blur': 'blur(8px)',
      '--sl-tray-rim': 'rgba(255, 255, 255, 0.06)',
      '--sl-card': 'rgba(13, 18, 27, 0.68)',
      '--sl-card-blur': 'blur(14px) saturate(125%)',
      '--sl-card-rim': 'rgba(255, 255, 255, 0.11)',
      '--sl-ease': 'cubic-bezier(0.16, 1, 0.3, 1)',
      '--sl-t-glide': '180ms',
      '--sl-t-hover': '140ms',
      '--sl-t-hero': '260ms',
      '--sl-t-enter': '220ms',
      '--sl-t-stagger': '35ms',
      '--sl-t-still': '120ms',
    });
  });

  it('is solid in the fallback: 92% or more, no blur, and every texture still on', () => {
    expect(solidSystem).toEqual(solid);
    expect(solid).toMatchObject({
      '--sl-tray': 'rgba(10, 13, 19, 0.94)',
      '--sl-card': 'rgba(18, 23, 33, 0.96)',
      '--sl-chrome': 'rgba(13, 16, 22, 0.92)',
      // The phone's rotary tile menu (ez-072).
      '--sl-menu': 'rgba(18, 23, 33, 0.96)',
      '--sl-tray-blur': 'none',
      '--sl-card-blur': 'none',
    });
    for (const name of ['--sl-tray', '--sl-card', '--sl-chrome', '--sl-ticker', '--sl-menu'])
      expect(color(solid![name]).a, name).toBeGreaterThanOrEqual(0.92);
    for (const name of ['--sl-twill', '--sl-grain', '--sl-beams', '--sl-scan', '--sl-dots', '--sl-satin'])
      expect(solid, name).not.toHaveProperty(name);
    // The phone's battery saver, the app's own switch, and the system's setting.
    expect(blocks[1]!.selector).toContain("[data-battery-saver='true']");
    expect(blocks[1]!.selector).toContain('.reduced-transparency');
    expect(theme).toContain('@media (prefers-reduced-transparency: reduce)');
  });

  it('has no grain on the desktop title bar, and keeps its hairline (ez-074)', () => {
    const bar = rules(read('slash.css')).filter((r) =>
      split(r.selector).some((s) => /(?:^|\s)header\.top(?:::\w+)?$/.test(s)),
    );
    expect(bar.map((r) => r.selector)).toContain(`${PREFIX} header.top::before`);
    for (const r of bar) expect(r.body, r.selector).not.toMatch(/grain|url\(/);
    expect(bar.find((r) => r.selector === `${PREFIX} header.top::before`)?.body).toContain(
      'box-shadow: var(--sl-rule)',
    );
    // The phone's own bar still has it.
    expect(read('slashPhone.css')).toContain('var(--sl-grain) 0 0 / var(--sl-grain-size)');
  });

  it('ends the Windows title bar at the window edge, and insets the others (ez-074)', () => {
    // The bar's own rule outranks titlebar.css, so the Windows one has to be here, and outrank it.
    const all = rules(read('slash.css'));
    const at = (selector: string) => all.findIndex((r) => r.selector === selector);
    const base = at(`${PREFIX} header.top`);
    const windows = at(`${PREFIX}[data-titlebar='windows'] header.top`);
    const mac = at(`${PREFIX}[data-titlebar='macos'] header.top`);
    expect(all[base]?.body).toContain('padding: 0 24px;');
    expect(windows).toBeGreaterThan(base);
    expect(all[windows]?.body).toBe('padding-right: 0;');
    expect(all[mac]?.body).toBe('padding-left: var(--titlebar-mac-pad);');
  });

  it('has small pictures for its textures', () => {
    const urls = [...theme.matchAll(/url\('([^']+)'\)/g)].map((m) => join(here, '../theme', m[1]!));
    expect(urls).toHaveLength(5);
    expect(urls.reduce((sum, file) => sum + statSync(file).size, 0)).toBeLessThan(45 * 1024);
  });

  const page = color(locked!['--sl-obsidian']).rgb;
  // The most of each channel in beams.webp: no pixel under a tray is lighter.
  const lit: Rgb = [92, 68, 41];
  it.each([
    ['--sl-btn-ink', '--sl-btn'],
    ['--sl-btn-n', '--sl-btn'],
    ['--sl-on-ink', '--sl-on'],
    ['--sl-on-ink', '--sl-on-2'],
    ['--sl-ink', '--sl-plate'],
    ['--sl-well-ink', '--sl-obsidian'],
  ])('AA: %s on %s', (ink, ground) => {
    const under = over(locked![ground], page);
    expect(contrast(over(locked![ink], under), under)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['--sl-ink', '--sl-ink-2', '--sl-ink-3', '--sl-link', '--sl-why', '--sl-trail', '--sl-lead'])(
    'AA: %s on a card, frosted over the beams and solid',
    (ink) => {
      const frosted = over(locked!['--sl-card'], over(locked!['--sl-tray'], lit));
      const plain = over(solid!['--sl-card'], over(solid!['--sl-tray'], page));
      for (const under of [frosted, plain])
        expect(contrast(over(locked![ink], under), under)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(['--sl-rank', '--sl-dir-1', '--sl-dir-2', '--sl-dir-3', '--sl-dir-4', '--sl-ink-2'])(
    'AA: %s in the side panel, which has no box',
    (ink) => {
      expect(contrast(color(locked![ink]).rgb, page)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe('a picked card on the desktop', () => {
  const desk = rules(sheets[0]![1]);
  const body = (sel: string) =>
    desk.filter((r) => split(r.selector).includes(`${PREFIX} ${sel}`)).map((r) => r.body);

  it('puts no label over the card', () => {
    expect(read('floodlight.css')).not.toContain('.is-picked::after');
    expect(read('cards.css')).not.toMatch(/\.is-picked[^{]*::after/);
  });

  it('tilts while the pointer or the focus is on it, also with reduced motion', () => {
    const held = '.fl-home .gc.marquee.is-picked:is(:hover, :focus-within)';
    expect(body('.fl-home .gc.marquee.is-picked')).toEqual(['transform: rotate(-1deg);']);
    expect(body(held)).toEqual(['transform: translateY(-2px) rotate(-1deg);', 'transform: rotate(-1deg);']);
    expect(body(`.rm ${held}`)).toEqual(['transform: rotate(-1deg);']);
  });

  it('has room under the cards of a row for the tilted corner', () => {
    const padding = /padding: ([^;]+);/.exec(body('.fl-home .home-row')[0] ?? '')?.[1] ?? '';
    const bottom = parseFloat(padding.split(' ')[2] ?? '0');
    // Half of a 600px card turned 1deg, and the 4px outline of a picked favourite.
    expect(bottom).toBeGreaterThan(300 * Math.sin(Math.PI / 180) + 4);
  });
});

describe('the top of the desktop Live page (ez-078)', () => {
  const PAGE = '.fl-home.home';
  /** One declaration of the last rule for exactly this selector, in a sheet. */
  const value = (sheet: string, selector: string, prop: string) => {
    const last = rules(read(sheet))
      .filter((r) => split(r.selector).includes(selector))
      .flatMap((r) => r.body.split(';').map(tidy))
      .filter((d) => d.startsWith(`${prop}: `))
      .at(-1);
    return last?.slice(prop.length + 2);
  };

  it('has the filter bar with the section links flush with it, before the page scrolls and after', () => {
    // The page's own space would show over the bar until it had scrolled away.
    expect(value('floodlight.css', PAGE, 'padding')?.split(' ')[0]).toBe('0');
    expect(value('slash.css', `${PREFIX} ${PAGE}`, 'padding')?.split(' ')[0]).toBe('0');
    expect(value('floodlight.css', '.fbar', 'position')).toBe('sticky');
    expect(value('floodlight.css', '.fbar', 'top')).toBe('0');
    expect(value('slash.css', `${PREFIX} .fbar`, 'top')).toBe('0');
    expect(value('slash.css', `${PREFIX} .fbar`, 'margin')?.split(' ')[0]).toBe('0');
    // A section link stops under the bar, as tall as it is now (`--fbar-h`, Home.tsx).
    expect(value('floodlight.css', "[id^='sec-']", 'scroll-margin-top')).toBe('var(--fbar-h, 96px)');
  });

  it('has no gap over the phone’s top bar either', () => {
    expect(value('mobile.css', '.m-chrome', 'position')).toBe('sticky');
    expect(value('mobile.css', '.m-chrome', 'top')).toBe('0');
  });

  it('draws the rim of the featured banner around its art, not under it', () => {
    const desk = '.fl-home .hero-card';
    const width = 'var(--sl-rw, 1px)';
    const all = rules(read('slash.css'));
    const rim = all.find(
      (r) => r.selector.includes(`${desk},`) && r.selector.endsWith(')::before') && /border: /.test(r.body),
    );
    expect(rim?.body).toContain(`inset: calc(-1 * ${width});`);
    // The tab hangs under the banner. The rim's last edge is past the art, over the tab's first pixels.
    expect(value('slash.css', `${PREFIX} ${desk}:has(> .hero-tab)::before`, 'bottom')).toBe(
      `calc(var(--hero-tab-h) - ${width})`,
    );
    // The phone's hero has no tab: its rim is outside on every side.
    expect(rim?.selector).toContain('.m-home .m-hero.billboard');
    expect(read('slashPhone.css')).not.toMatch(/\.m-hero\.billboard[^{},]*::before/);
    const fav = all.find((r) => r.body === '--sl-rw: 2px; --sl-rim: var(--ez-fav);');
    for (const banner of [`${desk}:has(.billboard.is-fav)`, '.m-home .m-hero.billboard.is-fav'])
      expect(fav?.selector).toContain(banner);
  });
});
