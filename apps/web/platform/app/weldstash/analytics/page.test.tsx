import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { AnalyticsOverviewPageProps } from '@/components/analytics/analytics-overview-page';

const shell = vi.hoisted(() => ({ props: null as AnalyticsOverviewPageProps | null }));

vi.mock('@/components/analytics/analytics-overview-page', () => ({
  AnalyticsOverviewPage: (props: AnalyticsOverviewPageProps) => {
    shell.props = props;
    return null;
  },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});

import Page from './figures';

describe('weldstash Analytics', () => {
  it('draws the shared overview from the stash analytics routes', () => {
    render(<Page />);
    expect(shell.props?.app).toBe('weldstash');
    expect(shell.props?.apiPrefix).toBe('/api/stash-analytics');
    expect(Object.keys(shell.props?.icons ?? {})).toEqual([
      'stash.units_in',
      'stash.units_out',
      'stash.stock_adjustments',
      'stash.pick_lists_completed',
      'stash.pick_time',
      'stash.stock_value',
      'stash.low_stock_items',
      'stash.out_of_stock_items',
    ]);
  });

  it('says the open numbers are counted now, whatever the range', () => {
    render(<Page />);
    expect(shell.props?.kpiHints?.['stash.stock_value']).toBe('Right now, whatever the range');
    expect(shell.props?.kpiHints?.['stash.low_stock_items']).toBe('Right now, whatever the range');
    expect(shell.props?.kpiHints?.['stash.out_of_stock_items']).toBe('Right now, whatever the range');
  });

  it('names the adjustment type rows instead of showing their raw key', () => {
    render(<Page />);
    const breakdown = {
      metric: 'stash.stock_adjustments',
      dimension: 'type',
      rows: [{ key: 'cycle_count', label: 'cycle_count', value: { kind: 'count' as const, value: 2 }, previous: null }],
      other: null,
    };
    const context = { app: 'weldstash', metric: undefined, label: '', locale: 'en', overview: {} as never };
    expect(shell.props?.renderBreakdown?.(breakdown, context)).toBeTruthy();
    const warehouse = { ...breakdown, dimension: 'warehouse' };
    expect(shell.props?.renderBreakdown?.(warehouse, context)).toBeUndefined();
  });
});
