import { describe, expect, it } from 'vitest';
import type { AnalyticsBreakdown } from '@weldsuite/app-api-client/schemas/analytics';
import { relabelBreakdown } from './use-keyed-breakdown';

const breakdown: AnalyticsBreakdown = {
  metric: 'stash.stock_adjustments',
  dimension: 'type',
  rows: [
    { key: 'damage', label: 'damage', value: { kind: 'count', value: 3 }, previous: null },
    { key: 'mystery', label: 'mystery', value: { kind: 'count', value: 1 }, previous: null },
  ],
  other: null,
};

describe('relabelBreakdown', () => {
  it('names the rows of a labelled dimension and leaves unknown keys as sent', () => {
    const out = relabelBreakdown(breakdown, { type: { damage: 'Damage' } });
    expect(out.rows.map((row) => row.label)).toEqual(['Damage', 'mystery']);
  });

  it('leaves other dimensions alone', () => {
    expect(relabelBreakdown(breakdown, { source: { link: 'Link' } })).toBe(breakdown);
  });
});
