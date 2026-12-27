import { describe, expect, it } from 'vitest';
import { ACTION_RULES, cardRules, cardsCss, PLATE_RULE, SLAB_RULES } from '../test/cards';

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

  it('starts every rule with the prefix that outranks the sheets loaded after it', () => {
    for (const { selector } of cardRules) {
      expect(selector.startsWith(PREFIX), selector).toBe(true);
    }
  });
});
