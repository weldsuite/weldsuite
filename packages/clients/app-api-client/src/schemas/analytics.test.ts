import { describe, expect, it } from 'vitest';
import { analyticsMetricsRequestSchema } from './analytics';

describe('analytics metrics request (ADR EVT-023)', () => {
  it('takes the headlines on their own, as WeldInsights asks', () => {
    expect(analyticsMetricsRequestSchema.safeParse({ range: 'last_30_days', headlines: true }).success).toBe(true);
  });

  it('takes metrics without the headlines', () => {
    expect(analyticsMetricsRequestSchema.safeParse({ metrics: [{ id: 'stash.units_in' }] }).success).toBe(true);
  });

  it.each([{}, { headlines: false }, { metrics: [] }, { headlines: false, metrics: [] }])(
    'refuses a request that asks for nothing: %j',
    (body) => {
      const parsed = analyticsMetricsRequestSchema.safeParse(body);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.path).toEqual(['metrics']);
    },
  );
});
