import { describe, expect, it } from 'vitest';
import { ACTION_RULES, cardRules, cardsCss, PANEL_RULES, PLATE_RULE, SLAB_RULES } from '../test/cards';

// What the cards are drawn with (ez-041). The values themselves are in theme/cards.test.ts.
const PREFIX = "html:root[data-theme][data-cards='hybrid-cb']";

describe('the cards’ stylesheet', () => {
  it('draws a nameplate as an opaque slanted plate with a 3px slash', () => {
    expect(PLATE_RULE.css).toMatchObject({
      background: 'var(--ez-plate-bg)',
      'border-left': '3px solid var(--ez-slash)',
      'clip-path': 'var(--ez-plate-clip)',
    });
    expect(ACTION_RULES.length).toBeGreaterThanOrEqual(2);
    for (const rule of ACTION_RULES) expect(rule.css.background).toBe('var(--ez-plate-bg)');
  });

  it('draws the top nav with the same frost and transparency as a card', () => {
    const nav = cardRules.find((r) => r.selector.endsWith(':where(.top, .m-chrome, .fbar.stuck)'));
    expect(nav?.css).toEqual({
      background: 'var(--ez-card-bg)',
      '-webkit-backdrop-filter': 'var(--ez-card-blur)',
      'backdrop-filter': 'var(--ez-card-blur)',
    });
  });

  it('draws a slab with the frosted fill, the rim, the 2px keyline and the shadow', () => {
    expect(SLAB_RULES[0]?.css).toMatchObject({
      background: 'var(--ez-card-bg)',
      border: '1px solid var(--ez-card-border)',
      'border-top': '2px solid var(--ez-key)',
      'box-shadow': 'var(--ez-card-shadow)',
    });
    for (const rule of SLAB_RULES) {
      expect(rule.css['-webkit-backdrop-filter'], rule.selector).toBe('var(--ez-card-blur)');
    }
  });

  it('draws a section panel as a frosted glass floor with a rim and a shadow', () => {
    expect(PANEL_RULES[0]?.css).toMatchObject({
      background: 'var(--ez-panel-bg)',
      border: '1px solid var(--ez-panel-border)',
      'box-shadow': 'var(--ez-panel-shadow)',
    });
    for (const rule of PANEL_RULES) {
      expect(rule.css['-webkit-backdrop-filter'], rule.selector).toBe('var(--ez-panel-blur)');
    }
    for (const section of ['.live-sec', '.m-lsec', '.news-daysec', '.m-daysec', '.hl-phone', '.set-panel'])
      expect(PANEL_RULES[0]!.selector).toContain(section);
    for (const rail of ['.rail-list', '.rail-streams', '.rail > section'])
      expect(PANEL_RULES[0]!.selector).not.toContain(rail);
  });

  it('lifts a card on a panel so its rim still reads against the floor', () => {
    const lift = cardRules.find((r) => r.css.background === 'var(--ez-card-lift)');
    expect(lift).toBeDefined();
    for (const card of [
      '.gc.marquee',
      '.m-tv',
      '.nc',
      '.grow',
      '.feed-row',
      '.hl-row',
      '.src-row',
      '.m-switch',
      '.box',
    ])
      expect(lift!.selector).toContain(card);
    expect(lift!.selector).not.toContain('.ch-card');
    for (const rail of ['.rail-list', '.rail-streams', '.rail .dl-list', '.rail .rules', '.rail .hl-row'])
      expect(lift!.selector).not.toContain(rail);
  });

  it('keeps the Multiview side panel off the section-panel floor and off frosted slabs', () => {
    for (const rule of PANEL_RULES) {
      expect(rule.selector).not.toMatch(/\.rail(?:-list|-streams| > section)/);
    }
    for (const rule of SLAB_RULES) {
      expect(rule.selector).not.toMatch(/\.rail(?:\s|\.|$)/);
      expect(rule.selector.replaceAll(':not(.hl-rail)', '')).not.toContain('.hl-rail');
    }
    const boxed = cardRules.filter((r) => {
      const selector = r.selector.replaceAll(':not(.hl-rail)', '');
      return (
        (selector.includes('.rail-list') ||
          selector.includes('.rail-streams') ||
          selector.includes('.rail > section') ||
          selector.includes('.rail .dl-list') ||
          selector.includes('.rail .rules') ||
          selector.includes('.rail .rl-b') ||
          selector.includes('.hl-rail')) &&
        (r.css.background === 'var(--ez-panel-bg)' ||
          r.css.background === 'var(--ez-card-bg)' ||
          r.css.background === 'var(--ez-card-lift)' ||
          r.css['backdrop-filter'] === 'var(--ez-card-blur)' ||
          r.css['backdrop-filter'] === 'var(--ez-panel-blur)')
      );
    });
    expect(boxed).toEqual([]);
  });

  it('keeps desktop game and clip cards on the lifted surface after later fills', () => {
    const fills = cardRules.filter((r) => r.selector.includes('.gc.marquee') && r.css.background);
    expect(fills.length).toBeGreaterThan(0);
    expect(fills.at(-1)!.css.background).toBe('var(--ez-card-lift)');
    const afterLift = fills.slice(fills.findIndex((r) => r.css.background === 'var(--ez-card-lift)') + 1);
    for (const rule of afterLift) expect(rule.css.background).toBe('var(--ez-card-lift)');
  });

  it('lifts a channel card through --chn-glass and leaves its studio-light layers alone', () => {
    const glass = cardRules.find((r) => r.selector.endsWith('.ch-card') && r.css['--chn-glass']);
    expect(glass?.css['--chn-glass']).toBe('var(--ez-card-lift)');
    expect(glass?.css.background).toBeUndefined();
    const painted = cardRules.filter((r) => r.selector.includes('.ch-card') && r.css.background);
    expect(painted).toEqual([]);
  });

  it('draws no panel or card around desktop Settings', () => {
    const settings = cardRules
      .filter((r) => r.css.background)
      .flatMap((r) => r.selector.split(','))
      .map((s) => s.trim())
      .filter((s) => /\.set-(screen|panel)/.test(s) && !s.includes('.m-app'));
    expect(settings.length).toBeGreaterThan(0);
    for (const s of settings) expect(s).toContain('.set-screen:not(:has(> .set-stage))');
  });

  it('keeps phone Settings boxes on the lifted surface', () => {
    const box = cardRules.filter((r) => r.selector.includes('.set-screen .box') && r.css.background);
    expect(box.length).toBeGreaterThan(0);
    expect(box.at(-1)!.css.background).toBe('var(--ez-card-lift)');
  });

  it('keeps rail side padding so focus rings, scale and favorite glows are not clipped', () => {
    const desk = cardRules.find((r) => r.selector.endsWith('.live-sec .home-row'));
    expect(desk?.css['padding-inline']).toBe('14px');
    expect(desk?.css['scroll-padding-inline']).toBe('14px');
    const phone = cardRules.find(
      (r) => r.selector.includes('.m-gcards.m-row') && r.css['padding-inline'] !== '0',
    );
    const phonePad = cardRules.find(
      (r) => r.selector.includes('.m-gcards.m-row') && (r.css.padding || r.css['padding-inline']),
    );
    expect(phone ?? phonePad).toBeDefined();
    const pad = (phone ?? phonePad)!.css;
    expect(pad['padding-inline'] === '0' || pad.padding?.includes(' 0')).toBe(false);
    expect(pad.padding ?? pad['padding-inline']).toMatch(/12px/);
  });

  it('has no colour or blur of its own, so the fallback reaches all of it', () => {
    expect(cardsCss).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|blur\(/i);
  });

  it('never clips a button: its plate is behind it, so the focus ring and touch area are whole', () => {
    const buttons = ['.m-shead-a', '.m-linkb', '.hl-all'];
    const clipped = [PLATE_RULE, ...ACTION_RULES].filter((r) => !r.selector.endsWith('::before'));
    for (const rule of clipped) {
      for (const button of buttons) expect(rule.selector, button).not.toContain(button);
    }
    const behind = ACTION_RULES.find((r) => r.selector.endsWith('::before'));
    for (const button of buttons) expect(behind?.selector).toContain(button);
    expect(behind?.css['z-index']).toBe('-1');
  });

  it('lets the entrance animations go, or the slabs in them would have nothing to blur', () => {
    const rule = cardRules.find((r) => r.css['animation-fill-mode']);
    expect(rule?.css['animation-fill-mode']).toBe('backwards');
    // A Settings section (on the phone it is over the background). Live's own are in slash.css.
    expect(rule?.selector).toContain('.set-panel.in');
  });

  it('draws a starred card with the amber rim and glow, under the focus ring’s weight (ez-053)', () => {
    const rim = cardRules.filter((r) => r.css.border === '2px solid var(--ez-fav)');
    expect(rim).toHaveLength(1);
    expect(rim[0]!.css['box-shadow']).toBe('var(--ez-fav-shadow)');
    for (const card of ['.gc.marquee', '.m-tv', '.m-hero.billboard'])
      expect(rim[0]!.selector).toContain(`${card}.is-fav`);
    expect(rim[0]!.selector).toContain('.hero-card:has(.billboard.is-fav)');
    // All of it is in `:where()`: anything more than the prefix would hide the controller's focus halo.
    expect(rim[0]!.selector.slice(PREFIX.length).trim()).toMatch(/^:where\(.*\)$/);
    // After the slab, or the slab's own rim would win.
    expect(cardRules.indexOf(rim[0]!)).toBeGreaterThan(cardRules.indexOf(SLAB_RULES[0]!));
  });

  it('never shrinks or wraps the tag and the pill', () => {
    const rule = cardRules.find((r) => r.selector.endsWith(':where(.gt-champ, .gt-fav)'));
    expect(rule?.css).toMatchObject({ flex: 'none', 'white-space': 'nowrap' });
  });

  it('starts every rule with the prefix that outranks the sheets loaded after it', () => {
    for (const { selector } of cardRules) {
      expect(selector.startsWith(PREFIX), selector).toBe(true);
    }
  });
});
