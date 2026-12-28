import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { en } from '@weldsuite/i18n/locales/en';
import { UsageMetersSection } from './usage-meters-section';

const ts = en.settings.billing.usageMeters;
const period = { start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z' };
const allowances = {
  seats: 3,
  includedTokensPerSeat: 0,
  includedTokens: 0,
  pastAllowance: 'spend' as const,
  apiRequestsPerMinute: null,
  storefrontFeeBasisPoints: 0,
  fileStorageGbPerSeat: null,
  fileStorageGb: null,
  meters: [{ meter: 'emails' as const, perSeat: 1000, perWorkspace: null, allowance: 3000, block: 1000, tokensPerBlock: 5 }],
  counts: [],
  analytics: { historyMonths: null, reportBuilder: true, scheduledReports: true, exports: true },
};

describe('UsageMetersSection', () => {
  it('shows a row per meter with used of allowance and the month', () => {
    render(
      <UsageMetersSection
        period={period}
        allowances={allowances}
        meters={[
          { meter: 'emails', used: 2500, allowance: 3000, blocksCharged: 0, tokensCharged: 0, mode: 'enforce' },
          { meter: 'workflow_runs', used: 1234, allowance: null, blocksCharged: 0, tokensCharged: 0, mode: 'enforce' },
        ]}
      />,
    );
    expect(screen.getByText('December 2026 · starts again on January 1, 2027')).toBeTruthy();
    expect(screen.getByText('2,500 of 3,000')).toBeTruthy();
    expect(screen.getByText('1,234 · Unlimited')).toBeTruthy();
    expect(screen.getByText('including CRM sequences')).toBeTruthy();
    expect(screen.getByText('Then 5 credits per 1,000')).toBeTruthy();
    // Only the limited meter has a bar, and it reads as a progress bar with a value.
    const bar = screen.getByRole('progressbar', { name: 'Emails sent' });
    expect(bar.getAttribute('aria-valuenow')).toBe('83');
    expect(screen.queryByRole('progressbar', { name: 'Workflow runs' })).toBeNull();
  });

  it('shows the credits spent past the allowance only when there are some', () => {
    render(
      <UsageMetersSection
        period={period}
        allowances={allowances}
        meters={[
          { meter: 'emails', used: 4000, allowance: 3000, blocksCharged: 1, tokensCharged: 5, mode: 'enforce' },
          { meter: 'sign_requests', used: 1, allowance: 10, blocksCharged: 0, tokensCharged: 0, mode: 'enforce' },
        ]}
      />,
    );
    expect(screen.getAllByText('5 credits spent past the allowance this month')).toHaveLength(1);
  });

  it('notes that shadow-mode usage is counted but not charged', () => {
    render(
      <UsageMetersSection
        period={period}
        allowances={allowances}
        meters={[{ meter: 'form_responses', used: 7, allowance: 100, blocksCharged: 0, tokensCharged: 0, mode: 'shadow' }]}
      />,
    );
    expect(screen.getByText(ts.shadowNote)).toBeTruthy();
  });

  it('shows an unknown meter by its key', () => {
    render(
      <UsageMetersSection
        period={period}
        allowances={allowances}
        meters={[{ meter: 'hosted_app_requests', used: 1, allowance: null, blocksCharged: 0, tokensCharged: 0, mode: 'shadow' }]}
      />,
    );
    const list = screen.getByRole('list');
    expect(within(list).getByText('hosted_app_requests')).toBeTruthy();
  });

  it('shows the empty and loading states', () => {
    const { rerender } = render(<UsageMetersSection meters={[]} period={period} allowances={allowances} />);
    expect(screen.getByText(ts.empty)).toBeTruthy();
    rerender(<UsageMetersSection meters={undefined} period={undefined} allowances={undefined} loading />);
    expect(screen.queryByText(ts.empty)).toBeNull();
    expect(screen.getByText(ts.description)).toBeTruthy();
  });
});
