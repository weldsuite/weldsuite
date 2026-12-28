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

import Page from './page';

afterEach(cleanup);

/** What the page calls the row of a breakdown that arrives with its raw key. */
function row(metric: string, dimension: string, key: string): string | undefined {
  const breakdown = {
    metric,
    dimension,
    rows: [{ key, label: key, value: { kind: 'count' as const, value: 2 }, previous: null }],
    other: null,
  };
  const context = { app: 'weldreach', metric: undefined, label: '', locale: 'en', overview: {} as never };
  const drawn = shell.props?.renderBreakdown?.(breakdown, context) as
    | { props: { breakdown: typeof breakdown } }
    | undefined;
  return drawn?.props.breakdown.rows[0]?.label;
}

describe('weldreach Analytics', () => {
  it('draws the shared overview from the reach analytics routes', () => {
    render(<Page />);
    expect(shell.props?.app).toBe('weldreach');
    expect(shell.props?.apiPrefix).toBe('/api/reach/analytics');
    expect(Object.keys(shell.props?.icons ?? {})).toEqual([
      'reach.sent',
      'reach.replies',
      'reach.interested',
      'reach.reply_rate',
      'reach.bounce_rate',
      'reach.unsubscribed',
    ]);
  });

  it('names the rows that arrive with a raw key', () => {
    render(<Page />);
    expect(row('reach.replies', 'label', 'meeting_request')).toBe('Meeting request');
    expect(row('x', 'unknown', 'raw')).toBeUndefined();
  });
});
