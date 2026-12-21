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

describe('weldsign Analytics', () => {
  it('draws the shared overview from the sign analytics routes', () => {
    render(<Page />);
    expect(shell.props?.app).toBe('weldsign');
    expect(shell.props?.apiPrefix).toBe('/api/sign-analytics');
    expect(Object.keys(shell.props?.icons ?? {})).toEqual([
      'sign.sent',
      'sign.completed',
      'sign.declined',
      'sign.time_to_sign',
      'sign.outstanding',
    ]);
  });

  it('says the open numbers are counted now, whatever the range', () => {
    render(<Page />);
    expect(shell.props?.kpiHints?.['sign.outstanding']).toBe('Right now, whatever the range');
  });
});
