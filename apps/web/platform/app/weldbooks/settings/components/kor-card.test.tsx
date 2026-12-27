import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  canEdit: true,
  toast: { success: vi.fn(), error: vi.fn() },
  salesApi: { getKor: vi.fn(), updateKor: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.canEdit }));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatMoney: (value: number) => `€${value}`, formatDate: (value: string) => value }),
}));
vi.mock('@/lib/api/domains/weldbooks-sales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/domains/weldbooks-sales')>()),
  salesApi: env.salesApi,
}));

import { KorCard, korProblem } from './kor-card';
import { renderWithProviders } from '../../invoices/components/test-utils';

const kor = (overrides: Record<string, unknown> = {}) => ({
  data: {
    enabled: true,
    startDate: '2026-01-01',
    endDate: null,
    turnoverLimit: null,
    entityId: 'ent_1',
    available: true,
    active: true,
    year: 2026,
    turnover: 5000,
    limit: 20000,
    defaultLimit: 20000,
    level: 'ok',
    crossedBy: null,
    ...overrides,
  },
});

describe('KorCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.canEdit = true;
    env.salesApi.getKor.mockResolvedValue(kor());
    env.salesApi.updateKor.mockResolvedValue(kor());
  });

  it('shows the turnover of the year against the limit', async () => {
    renderWithProviders(<KorCard />);
    expect(await screen.findByText('€5000 of €20000')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Turnover in 2026' })).toHaveAttribute('aria-valuenow', '25');
    expect(screen.queryByText('You passed the KOR limit')).not.toBeInTheDocument();
  });

  it('saves the date VAT is charged again and an own limit', async () => {
    const user = userEvent.setup();
    renderWithProviders(<KorCard />);
    fireEvent.change(await screen.findByLabelText('VAT is charged again from'), { target: { value: '2026-11-02' } });
    fireEvent.change(screen.getByLabelText('Turnover limit per calendar year'), { target: { value: '25000' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(env.salesApi.updateKor).toHaveBeenCalledWith({
        enabled: true,
        startDate: '2026-01-01',
        endDate: '2026-11-02',
        turnoverLimit: 25000,
      }),
    );
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('KOR settings saved'));
  });

  it('asks for a start date when it is switched on', async () => {
    const user = userEvent.setup();
    env.salesApi.getKor.mockResolvedValue(kor({ enabled: false, startDate: null, active: false }));
    renderWithProviders(<KorCard />);
    await user.click(await screen.findByRole('switch', { name: 'This business uses the KOR' }));
    expect(screen.getByText('Enter the date the KOR starts.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('names the invoice that passed the limit', async () => {
    env.salesApi.getKor.mockResolvedValue(
      kor({ turnover: 21000, level: 'over', crossedBy: { invoiceId: 'inv_1', invoiceNumber: 'F-12', issueDate: '2026-10-03' } }),
    );
    renderWithProviders(<KorCard />);
    expect(await screen.findByText('You passed the KOR limit')).toBeInTheDocument();
    expect(screen.getByText(/Invoice F-12 of 2026-10-03 passed the limit/)).toHaveTextContent('enter 2026-10-03 as the date');
  });

  it('only shows it to someone who may not change it', async () => {
    env.canEdit = false;
    renderWithProviders(<KorCard />);
    expect(await screen.findByRole('switch', { name: 'This business uses the KOR' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('knows what is wrong with the dates and the limit', () => {
    const draft = { enabled: true, startDate: '2026-01-01', endDate: '', limit: '' };
    expect(korProblem(draft)).toBeNull();
    expect(korProblem({ ...draft, endDate: '2025-12-31' })).toBe('endBeforeStart');
    expect(korProblem({ ...draft, limit: '0' })).toBe('limitInvalid');
  });
});
