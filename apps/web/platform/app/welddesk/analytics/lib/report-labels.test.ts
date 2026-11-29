import { describe, expect, it } from 'vitest';
import { isCategoryMetric } from './report-labels';

describe('isCategoryMetric', () => {
  it('is true for breakdowns, which "Maximum items" caps', () => {
    for (const metric of ['tickets_by_status', 'top_customers', 'resolved_per_agent', 'ratings_distribution']) {
      expect(isCategoryMetric(metric)).toBe(true);
    }
  });

  it('is false for series over time and for no metric yet', () => {
    for (const metric of ['tickets_created', 'avg_first_response', 'csat_score', '']) {
      expect(isCategoryMetric(metric)).toBe(false);
    }
  });
});
