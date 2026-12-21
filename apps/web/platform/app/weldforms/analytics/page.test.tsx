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

import Page from './page';

describe('weldforms Analytics', () => {
  it('draws the shared overview from the forms analytics routes', () => {
    render(<Page />);
    expect(shell.props?.app).toBe('weldforms');
    expect(shell.props?.apiPrefix).toBe('/api/forms-analytics');
    expect(Object.keys(shell.props?.icons ?? {})).toEqual([
      'forms.responses',
      'forms.started',
      'forms.completion_rate',
      'forms.time_to_complete',
    ]);
  });

  it('names the source rows like the form Insights tab, and leaves form rows to the page', () => {
    render(<Page />);
    const breakdown = {
      metric: 'forms.responses',
      dimension: 'source',
      rows: [{ key: 'qr', label: 'qr', value: { kind: 'count' as const, value: 2 }, previous: null }],
      other: null,
    };
    const context = { app: 'weldforms', metric: undefined, label: '', locale: 'en', overview: {} as never };
    expect(shell.props?.renderBreakdown?.(breakdown, context)).toBeTruthy();
    expect(shell.props?.renderBreakdown?.({ ...breakdown, dimension: 'form' }, context)).toBeUndefined();
  });
});
