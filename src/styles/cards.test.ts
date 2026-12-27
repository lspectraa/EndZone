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

  it('draws a section panel as a frosted, mostly opaque floor with a rim and a shadow', () => {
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
  });

  it('lifts a card on a panel so its rim still reads against the floor', () => {
    const lift = cardRules.find((r) => r.css.background === 'var(--ez-card-lift)');
    expect(lift).toBeDefined();
    for (const card of ['.gc.marquee', '.m-tv', '.ch-card', '.nc']) expect(lift!.selector).toContain(card);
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
    // The featured card on Live, and a Settings section (on the phone it is over the background).
    for (const entrance of ['.feat-wrap.rise', '.set-panel.in']) expect(rule?.selector).toContain(entrance);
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

  it('moves PICKED out of the corner the tag has', () => {
    const rule = cardRules.find((r) =>
      r.selector.endsWith(':where(.gc.marquee.is-picked:has(.mq-meta))::after'),
    );
    expect(rule?.css).toEqual({ top: 'auto', bottom: '0' });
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
