import { describe, expect, it } from 'vitest';
import { usageGrid } from './usage-grid';

// Friday 27 November 2026; the grid's first Monday is 1 June.
const grid = usageGrid(
  {
    from: '2026-06-03',
    to: '2026-11-27',
    days: [
      { day: '2026-06-03', events: 2 },
      { day: '2026-11-23', events: 9 },
      { day: '2026-11-27', events: 5 },
    ],
  },
  'en',
);

describe('usageGrid', () => {
  it('puts each day in its week and weekday, the current week last', () => {
    expect(grid.columns).toHaveLength(26);
    expect(grid.columns[0]).toBe('Jun 1');
    expect(grid.columns.at(-1)).toBe('Nov 23');
    expect(grid.rows[0]).toBe('Mon');
    expect(grid.values[2][0]).toBe(2);
    expect(grid.values[0][25]).toBe(9);
    expect(grid.values[4][25]).toBe(5);
    expect(grid.values[1][25]).toBe(0);
  });

  it('leaves days before the period and after today blank', () => {
    expect(grid.values[0][0]).toBeNull();
    expect(grid.values[1][0]).toBeNull();
    expect(grid.values[5][25]).toBeNull();
  });

  it('names the first week of a month, away from the right edge', () => {
    expect(grid.columnTicks.map((week) => grid.columns[week])).toEqual(['Jul 6', 'Aug 3', 'Sep 7', 'Oct 5', 'Nov 2']);
  });

  it('writes a square out as its day', () => {
    expect(grid.dayTitle('Mon', 'Nov 23')).toBe('Monday, November 23, 2026');
  });

  it('keeps a rare peak from fading the other days', () => {
    const days = Array.from({ length: 20 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, events: i === 0 ? 5000 : 10 }));
    expect(usageGrid({ from: '2026-06-03', to: '2026-11-27', days }, 'en').max).toBe(10);
    expect(usageGrid({ from: '2026-06-03', to: '2026-11-27', days: [] }, 'en').max).toBe(0);
  });
});
