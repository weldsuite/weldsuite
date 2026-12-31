import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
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
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

vi.mock('@/lib/router', async () => ({ Link: (await import('../test/setup')).LinkStub }));

import Page from './figures-page';

afterEach(cleanup);

/** What the page calls the row of a breakdown that arrives with its raw key. */
function row(metric: string, dimension: string, key: string): string | undefined {
  const breakdown = {
    metric,
    dimension,
    rows: [{ key, label: key, value: { kind: 'count' as const, value: 2 }, previous: null }],
    other: null,
  };
  const context = { app: 'weldcommerce', metric: undefined, label: '', locale: 'en', overview: {} as never };
  const drawn = shell.props?.renderBreakdown?.(breakdown, context) as
    | { props: { breakdown: typeof breakdown } }
    | undefined;
  return drawn?.props.breakdown.rows[0]?.label;
}

describe('weldcommerce Analytics', () => {
  it('draws the shared overview from the commerce analytics routes', () => {
    render(<Page />);
    expect(shell.props?.app).toBe('weldcommerce');
    expect(shell.props?.apiPrefix).toBe('/api/commerce-analytics');
    expect(Object.keys(shell.props?.icons ?? {})).toEqual([
      'commerce.revenue',
      'commerce.orders',
      'commerce.average_order_value',
      'commerce.units_sold',
      'commerce.refunds',
      'commerce.cancellation_rate',
      'commerce.awaiting_fulfilment',
    ]);
  });

  it('says the open numbers are counted now, whatever the range', () => {
    render(<Page />);
    expect(shell.props?.kpiHints).toEqual({
      'commerce.awaiting_fulfilment': 'Right now, whatever the range',
    });
  });

  it('names the rows that arrive with a raw key', () => {
    render(<Page />);
    expect(row('commerce.revenue', 'source', 'storefront')).toBe('Storefront');
    expect(row('commerce.revenue', 'country', 'NL')).toBe('Netherlands');
    expect(row('commerce.revenue', 'source', 'etsy')).toBe('etsy');
    expect(row('x', 'unknown', 'raw')).toBeUndefined();
  });
});
