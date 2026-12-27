import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  salesApi: { getEuKorStatement: vi.fn(), markEuKorFiled: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/lib/router', async () => {
  const { HrefLink } = await import('../../invoices/components/test-utils');
  return { Link: HrefLink };
});
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatMoney: (value: number) => `€${value}`,
    formatDate: (value: string) => value,
    today: () => '2026-12-27',
  }),
}));
vi.mock('@/lib/api/domains/weldbooks-sales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/domains/weldbooks-sales')>()),
  salesApi: env.salesApi,
}));

import EuKorStatementPage from './page';
import { renderWithProviders } from '../../invoices/components/test-utils';

const statement = (overrides: Record<string, unknown> = {}) => ({
  data: {
    entityId: 'ent_1', year: 2026, quarter: 3, periodStart: '2026-07-01', periodEnd: '2026-09-30', dueDate: '2026-10-31',
    currency: 'EUR', registered: true, filed: false,
    lines: [{ country: 'NL', turnover: 3000 }, { country: 'DE', turnover: 1200 }],
    total: 4200, foreignCurrencies: [], ...overrides,
  },
});

describe('EuKorStatementPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.salesApi.getEuKorStatement.mockResolvedValue(statement());
    env.salesApi.markEuKorFiled.mockResolvedValue(statement({ filed: true }));
  });

  it('shows the last finished quarter per country, and marks it as filed', async () => {
    const user = userEvent.setup();
    renderWithProviders(<EuKorStatementPage />);
    const table = await screen.findByRole('table', { name: 'Quarter 3 of 2026' });
    expect(within(table).getByRole('row', { name: /Germany/ })).toHaveTextContent('€1200');
    expect(within(table).getByRole('row', { name: /^Total/ })).toHaveTextContent('€4200');
    expect(screen.getByText(/Send the statement by 2026-10-31/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await navigator.clipboard.readText()).toContain('DE\t1200.00');
    await user.click(screen.getByRole('button', { name: 'Mark as filed' }));
    await waitFor(() => expect(env.salesApi.markEuKorFiled).toHaveBeenCalledWith({ year: 2026, quarter: 3, filed: true }));
  });

  it('says so when the company was not in the scheme, and when it can not be loaded', async () => {
    env.salesApi.getEuKorStatement.mockResolvedValue(statement({ registered: false }));
    const { unmount } = renderWithProviders(<EuKorStatementPage />);
    expect(await screen.findByText('No EU-KOR in this quarter')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the settings' })).toHaveAttribute('href', '/settings/entities/ent_1');
    expect(screen.queryByRole('button', { name: 'Mark as filed' })).not.toBeInTheDocument();
    unmount();
    env.salesApi.getEuKorStatement.mockRejectedValue(new Error('No connection'));
    renderWithProviders(<EuKorStatementPage />);
    expect(await screen.findByText('Could not load the turnover statement')).toBeInTheDocument();
  });
});
