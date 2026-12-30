import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Forecast, WhatIf } from '@/lib/api/domains/weldbooks-assistant';

const env = vi.hoisted(() => ({ forecast: null as unknown, idea: null as unknown, asked: [] as string[] }));

vi.mock('@/components/object-panel', () => ({ useObjectPanelUrlSync: () => undefined }));
vi.mock('@/components/object-panel/record-link', () => ({ RecordLink: ({ label }: { label: string }) => <span>{label}</span> }));
vi.mock('@weldsuite/ui/components/comparison-chart', () => ({
  ComparisonChart: ({ points }: { points: Array<{ compareValue?: number }> }) => (
    <div data-testid="chart" data-compared={points[0]?.compareValue !== undefined} />
  ),
}));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatMoney: (amount: number | string) => `€${Number(amount).toLocaleString('en')}`,
    formatDate: (date: string) => date,
    today: () => '2027-01-11',
  }),
}));
vi.mock('../../dashboard/components/use-chart-format', () => ({ useChartFormat: () => ({ compactMoney: String }) }));
vi.mock('@/hooks/queries/use-weldbooks-assistant-queries', () => ({
  isBooksAssistantAvailable: () => true,
  isBooksAssistantAiAvailable: () => true,
  useForecast: () => ({ data: env.forecast, isError: false }),
  useWhatIf: () => ({
    isPending: false,
    mutate: (text: string, options: { onSuccess: (idea: WhatIf) => void }) => {
      env.asked.push(text);
      options.onSuccess(env.idea as WhatIf);
    },
  }),
}));

import { renderWithProviders } from '../../banking/components/test-utils';
import LookAheadPage from './page';

const forecast: Forecast = {
  currency: 'EUR',
  today: '2027-01-11',
  until: '2027-04-30',
  balance: '9000.00',
  keepAtLeast: 5000,
  events: [
    { date: '2027-01-20', amount: '4000.00', kind: 'invoice', label: 'Studio Noord', id: 'inv_1', contactId: 'acn_1' },
    { date: '2027-01-25', amount: '-3000.00', kind: 'bill', label: 'Houtland', id: 'bill_1', contactId: 'acn_2' },
  ],
};

describe('the look ahead', () => {
  beforeEach(() => {
    env.forecast = forecast;
    env.asked = [];
  });

  it('says whether there is enough, and what it counted', () => {
    renderWithProviders(<LookAheadPage />);
    expect(screen.getByText('You have enough in the bank.')).toBeInTheDocument();
    expect(screen.getByText('Studio Noord')).toBeInTheDocument();
    expect(screen.getByTestId('chart')).toHaveAttribute('data-compared', 'false');
  });

  it('draws what the person wants to try next to how it is now', async () => {
    env.idea = { kind: 'monthly', amount: '-3900.00', estimated: true, from: '2027-02-01', label: 'New colleague' } satisfies WhatIf;
    const user = userEvent.setup();
    renderWithProviders(<LookAheadPage />);
    await user.click(screen.getByRole('button', { name: 'Can I hire someone?' }));
    expect(env.asked).toEqual(['Can I hire someone from next month?']);
    expect(screen.getByText('No, you would run out of money.')).toBeInTheDocument();
    expect(screen.getByText(/The amount is my estimate/)).toBeInTheDocument();
    expect(screen.getAllByText('New colleague')).toHaveLength(3);
    expect(screen.getByTestId('chart')).toHaveAttribute('data-compared', 'true');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByText('You have enough in the bank.')).toBeInTheDocument();
  });

  it('tries a customer who pays late without asking the model', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LookAheadPage />);
    await user.click(screen.getByRole('button', { name: 'What if Studio Noord pays late?' }));
    expect(screen.getByText('Yes, that fits.')).toBeInTheDocument();
    expect(screen.getByText('Studio Noord pays 30 days late')).toBeInTheDocument();
    expect(env.asked).toEqual([]);
  });

  it('says so when it does not understand', async () => {
    env.idea = { kind: 'unclear' } satisfies WhatIf;
    const user = userEvent.setup();
    renderWithProviders(<LookAheadPage />);
    await user.type(screen.getByRole('textbox'), 'hello{Enter}');
    expect(screen.getByText('I do not see what to try.')).toBeInTheDocument();
  });
});
