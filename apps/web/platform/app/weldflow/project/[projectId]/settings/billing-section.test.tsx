import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({
  available: true,
  project: {} as Record<string, unknown>,
  update: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@/hooks/queries/use-projects-queries', () => ({
  projectKeys: { all: ['projects'] },
  useProject: () => ({ isError: false, data: { data: state.project } }),
}));
vi.mock('@/hooks/queries/use-weldbooks-time-billing-queries', () => ({
  isTimeBillingAvailable: () => state.available,
  timeBillingKeys: { all: ['time-billing'] },
  useProjectInvoicing: () => ({ data: undefined }),
}));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompany: (id: string) => ({ data: id === 'cmp_1' ? { data: { id, displayName: 'Acme' } } : undefined }),
  useCompanies: () => ({ isLoading: false, data: { data: [{ id: 'cmp_1', displayName: 'Acme' }, { id: 'cmp_2', displayName: 'Van Dijk' }] } }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/app/weldflow/lib/api-client', () => ({ projectsApi: { update: state.update } }));
vi.mock('sonner', () => ({ toast: { success: state.success, error: state.error } }));

import { BillingSection } from './billing-section';

// jsdom lacks what cmdk and Radix ask for.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.scrollIntoView ??= () => undefined;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

function mount() {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <BillingSection projectId="p1" />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), view };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.available = true;
  state.project = { customerId: 'cmp_1', isBillable: true, hourlyRate: '95.00', budgetCurrency: 'EUR' };
  state.update.mockResolvedValue({ success: true });
});

describe('BillingSection', () => {
  it('saves another customer and rate', async () => {
    const { user } = mount();
    expect(screen.getByLabelText('Hourly rate (EUR)')).toHaveValue('95');
    await user.click(screen.getByRole('button', { name: 'Customer' }));
    await user.click(await screen.findByText('Van Dijk'));
    await user.clear(screen.getByLabelText('Hourly rate (EUR)'));
    await user.type(screen.getByLabelText('Hourly rate (EUR)'), '110,5');
    await user.click(screen.getByRole('button', { name: 'Save billing' }));
    await waitFor(() => expect(state.success).toHaveBeenCalledWith('Billing saved'));
    expect(state.update).toHaveBeenCalledWith('p1', { isBillable: true, hourlyRate: '110.5', customerId: 'cmp_2', counterpartyId: null });
  });

  it('does not save text that is not a rate, and shows why a save failed', async () => {
    const { user } = mount();
    const rate = screen.getByLabelText('Hourly rate (EUR)');
    await user.type(rate, 'x');
    await user.click(screen.getByRole('button', { name: 'Save billing' }));
    expect(rate).toHaveAttribute('aria-invalid', 'true');
    expect(state.update).not.toHaveBeenCalled();

    state.update.mockResolvedValue({ success: false, error: 'No access' });
    await user.clear(rate);
    await user.click(screen.getByRole('switch', { name: 'The hours of this project can be invoiced' }));
    await user.click(screen.getByRole('button', { name: 'Save billing' }));
    await waitFor(() => expect(state.error).toHaveBeenCalledWith('No access'));
    expect(state.update).toHaveBeenCalledWith('p1', { isBillable: false, hourlyRate: null });
  });

  it('shows nothing where WeldBooks does not invoice time', () => {
    state.available = false;
    const { view } = mount();
    expect(view.container).toBeEmptyDOMElement();
  });
});
