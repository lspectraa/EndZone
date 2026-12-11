import { describe, expect, it } from 'vitest';
import { layoutGeometry } from './slots';
import { fitRows, type RowSpec } from './useRowFit';

const desktop: RowSpec = { header: 28, footer: 22, row: 56, gap: 6, padY: 12, max: 3 };
const phone: RowSpec = { header: 28, footer: 22, row: 48, gap: 6, padY: 12, max: 3 };
const narrow: RowSpec = { header: 28, footer: 22, row: 44, gap: 6, padY: 12, max: 3 };

function used(height: number, spec: RowSpec): number {
  const fit = fitRows(height, spec);
  const header = fit.showHeader ? spec.header : 0;
  const footer = fit.showFooter ? spec.footer : 0;
  const gaps = Math.max(0, fit.rows - 1) * spec.gap;
  return header + footer + spec.padY + fit.rows * spec.row + gaps;
}

describe('useRowFit', () => {
  it('never renders a partial row', () => {
    const cell = layoutGeometry('quad', 1416, 700).rects[1]!;
    const cases: { name: string; height: number; spec: RowSpec; rows: number }[] = [
      { name: 'MB1', height: cell.h, spec: desktop, rows: 3 },
      { name: 'PM4', height: 70, spec: desktop, rows: 1 },
      { name: 'PM5', height: 220, spec: phone, rows: 3 },
      { name: 'PM6', height: 160, spec: narrow, rows: 2 },
      { name: 'LM1', height: 170, spec: narrow, rows: 2 },
    ];
    for (const sample of cases) {
      const fit = fitRows(sample.height, sample.spec);
      expect(fit.rows, sample.name).toBe(sample.rows);
      expect(Number.isInteger(fit.rows)).toBe(true);
      expect(used(sample.height, sample.spec)).toBeLessThanOrEqual(sample.height);
      if (sample.name === 'PM4') {
        expect(fit.showHeader).toBe(false);
        expect(fit.showFooter).toBe(false);
      }
    }
    expect(fitRows(40, desktop).collapsed).toBe(true);
  });

  it('LM1 gives 2 rows', () => {
    const landscape: RowSpec = { header: 22, footer: 0, row: 64, gap: 6, padY: 8, max: 3 };
    const fit = fitRows(170, landscape);
    expect(fit.rows).toBe(2);
    expect(used(170, landscape)).toBeLessThanOrEqual(170);
  });
});
