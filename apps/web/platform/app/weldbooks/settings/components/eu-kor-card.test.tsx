import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  canEdit: true,
  toast: { success: vi.fn(), error: vi.fn() },
  salesApi: { getEuKor: vi.fn(), updateEuKor: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.canEdit }));
vi.mock('@/lib/router', async () => {
  const { HrefLink } = await import('../../invoices/components/test-utils');
  return { Link: HrefLink };
});
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatMoney: (value: number) => `€${value}`, formatDate: (value: string) => value }),
}));
vi.mock('@/lib/api/domains/weldbooks-sales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/domains/weldbooks-sales')>()),
  salesApi: env.salesApi,
}));

import { EuKorCard, euKorProblem } from './eu-kor-card';
import { renderWithProviders } from '../../invoices/components/test-utils';

const scheme = (overrides: Record<string, unknown> = {}) => ({
  data: {
    entityId: 'ent_1', available: true, active: true, startDate: '2026-01-01', endDate: null, year: 2026,
    turnover: 85000, limit: 100000, level: 'near', crossedBy: null,
    countries: [
      { country: 'DE', exempt: true, turnover: 26000, limit: 25000, level: 'over' },
      { country: 'NL', exempt: false, turnover: 59000, limit: null, level: 'ok' },
    ],
    ...overrides,
  },
});
const off = () => scheme({ active: false, startDate: null, turnover: 0, level: 'ok', countries: [] });

describe('EuKorCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.canEdit = true;
    env.salesApi.getEuKor.mockResolvedValue(scheme());
    env.salesApi.updateEuKor.mockResolvedValue(scheme());
  });

  it('shows the turnover in the whole EU and per country against the limits', async () => {
    renderWithProviders(<EuKorCard />);
    expect(await screen.findByRole('progressbar', { name: 'Turnover in the EU in 2026' })).toHaveAttribute('aria-valuenow', '85');
    expect(screen.getByText('€26000 of €25000')).toBeInTheDocument();
    expect(screen.getByText('€59000')).toBeInTheDocument();
    expect(screen.getByText(/close to the limit for the whole EU/)).toBeInTheDocument();
    expect(screen.getByText(/You passed the limit in Germany/)).toBeInTheDocument();
  });

  it('leaves the turnover out for a company with another currency', async () => {
    env.salesApi.getEuKor.mockResolvedValue(scheme({ limit: null, turnover: 0, level: 'ok' }));
    renderWithProviders(<EuKorCard />);
    expect(await screen.findByDisplayValue('2026-01-01')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('is set up with a start date and countries', async () => {
    env.salesApi.getEuKor.mockResolvedValue(off());
    const user = userEvent.setup();
    renderWithProviders(<EuKorCard />);
    expect(await screen.findByLabelText('Start date')).toHaveValue('');
    expect(screen.queryByTestId('eu-kor-turnover')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Add a country'), 'France');
    expect(screen.getByText('Enter the date the EU-KOR starts.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-04-01' } });
    await user.selectOptions(screen.getByLabelText('Add a country'), 'Germany');
    await user.type(screen.getByLabelText('Turnover limit in Germany (EUR)'), '25000');
    await user.click(screen.getByRole('button', { name: 'Remove France' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(env.salesApi.updateEuKor).toHaveBeenCalledWith({
        startDate: '2026-04-01',
        endDate: null,
        countries: [{ country: 'DE', limit: 25000 }],
      }),
    );
  });

  it('can only be read without the permission', async () => {
    env.canEdit = false;
    renderWithProviders(<EuKorCard />);
    expect(await screen.findByLabelText('Start date')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });
});

describe('euKorProblem', () => {
  it('says what is missing', () => {
    const draft = { startDate: '2026-01-01', endDate: '', countries: [{ country: 'DE', limit: '' }] };
    expect(euKorProblem(draft)).toBeNull();
    expect(euKorProblem({ startDate: '', endDate: '', countries: [] })).toBeNull();
    expect(euKorProblem({ ...draft, startDate: '' })).toBe('startMissing');
    expect(euKorProblem({ ...draft, countries: [] })).toBe('countryMissing');
    expect(euKorProblem({ ...draft, endDate: '2025-12-31' })).toBe('endBeforeStart');
    expect(euKorProblem({ ...draft, countries: [{ country: 'DE', limit: '0' }] })).toBe('limitInvalid');
  });
});
