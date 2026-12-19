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

import MailAnalyticsPage from './page';

describe('WeldMail Analytics', () => {
  it('draws the shared overview from the mail analytics routes', () => {
    render(<MailAnalyticsPage />);
    expect(shell.props?.app).toBe('weldmail');
    expect(shell.props?.apiPrefix).toBe('/api/mail-analytics');
    expect(Object.keys(shell.props?.icons ?? {})).toEqual([
      'mail.received',
      'mail.sent',
      'mail.first_reply_time',
      'mail.unanswered_threads',
    ]);
  });

  it('says the unanswered threads are counted now, whatever the range', () => {
    render(<MailAnalyticsPage />);
    expect(shell.props?.kpiHints?.['mail.unanswered_threads']).toBe('Right now, whatever the range');
  });
});
