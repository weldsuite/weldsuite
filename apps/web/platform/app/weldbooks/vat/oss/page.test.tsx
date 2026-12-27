import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  salesApi: { getOss: vi.fn(), getOssReturn: vi.fn(), markOssFiled: vi.fn() },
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
    formatNumber: String,
    formatDate: (value: string) => value,
    today: () => '2026-12-27',
  }),
}));
vi.mock('@/lib/api/domains/weldbooks-sales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/domains/weldbooks-sales')>()),
  salesApi: env.salesApi,
}));

import OssReturnPage from './page';
import { renderWithProviders } from '../../invoices/components/test-utils';

const report = (overrides: Record<string, unknown> = {}) => ({
  data: {
    entityId: 'ent_1', year: 2026, quarter: 3, periodStart: '2026-07-01', periodEnd: '2026-09-30', dueDate: '2026-10-31',
    currency: 'EUR', registered: true, filed: false,
    lines: [
      { country: 'DE', supply: 'goods', rate: 19, taxable: 100, tax: 19 },
      { country: 'FR', supply: 'services', rate: 20, taxable: 50, tax: 10 },
    ],
    totals: { taxable: 150, tax: 29 },
    corrections: [], correctionTax: 0, foreignCurrencies: [], missingInvoices: [], ...overrides,
  },
});
const status = (overrides: Record<string, unknown> = {}) => ({
  data: {
    entityId: 'ent_1', available: true, registered: true, registeredFrom: '2026-01-01', year: 2026, turnover: 2500,
    previousTurnover: 0, limit: 10000, level: 'ok', crossedBy: null, rates: [], ...overrides,
  },
});

describe('OssReturnPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.salesApi.getOss.mockResolvedValue(status());
    env.salesApi.getOssReturn.mockResolvedValue(report());
    env.salesApi.markOssFiled.mockResolvedValue(report({ filed: true }));
  });

  it('opens on the last finished quarter, per country and rate', async () => {
    renderWithProviders(<OssReturnPage />);
    const table = await screen.findByRole('table', { name: 'Quarter 3 of 2026' });
    expect(env.salesApi.getOssReturn).toHaveBeenCalledWith(2026, 3);
    const germany = within(table).getByRole('row', { name: /Germany/ });
    expect(germany).toHaveTextContent('Germanygoods19%€100€19');
    expect(within(table).getByRole('row', { name: /^Total/ })).toHaveTextContent('€150€29');
    expect(screen.getByText(/File and pay by 2026-10-31/)).toBeInTheDocument();
    expect(screen.queryByTestId('oss-threshold')).not.toBeInTheDocument();
  });

  it('shows another quarter', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OssReturnPage />);
    await user.selectOptions(screen.getByLabelText('Quarter'), 'Quarter 1 of 2026');
    await waitFor(() => expect(env.salesApi.getOssReturn).toHaveBeenCalledWith(2026, 1));
  });

  it('copies the figures and marks the return as filed', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OssReturnPage />);
    await user.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(await navigator.clipboard.readText()).toContain('DE\tgoods\t19\t100.00\t19.00');
    await user.click(screen.getByRole('button', { name: 'Mark as filed' }));
    await waitFor(() => expect(env.salesApi.markOssFiled).toHaveBeenCalledWith({ year: 2026, quarter: 3, filed: true }));
  });

  it('lists what changes earlier quarters apart, with what is left to pay', async () => {
    env.salesApi.getOssReturn.mockResolvedValue(
      report({ corrections: [{ year: 2026, quarter: 2, country: 'DE', taxable: -50, tax: -9.5 }], correctionTax: -9.5 }),
    );
    renderWithProviders(<OssReturnPage />);
    const table = await screen.findByRole('table', { name: 'Changes to earlier quarters' });
    expect(within(table).getByRole('row', { name: /Quarter 2 of 2026/ })).toHaveTextContent('€-9.5');
    expect(screen.getByText('€19.5')).toBeInTheDocument();
  });

  it('shows the threshold and where to register while there is no registration', async () => {
    env.salesApi.getOss.mockResolvedValue(status({ registered: false, turnover: 12000, level: 'over' }));
    env.salesApi.getOssReturn.mockResolvedValue(report({ registered: false, lines: [], totals: { taxable: 0, tax: 0 } }));
    renderWithProviders(<OssReturnPage />);
    expect(await screen.findByRole('progressbar', { name: 'EU sales to consumers in 2026' })).toBeInTheDocument();
    expect(screen.getByText(/You are over the threshold/)).toBeInTheDocument();
    expect(await screen.findByText('No OSS registration in this quarter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark as filed' })).not.toBeInTheDocument();
  });
});
