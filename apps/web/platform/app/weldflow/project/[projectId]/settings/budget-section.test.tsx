import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({
  project: {} as Record<string, unknown>,
  projectError: false,
  baselines: [] as unknown[],
  update: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@/hooks/queries/use-projects-queries', () => ({
  projectKeys: { all: ['projects'] },
  useProject: () => ({ isError: state.projectError, data: { data: state.project } }),
}));
vi.mock('@/hooks/queries/use-flow-approvals-queries', () => ({
  useBaselines: () => ({ isError: false, data: state.baselines }),
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({ projectsApi: { update: state.update } }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('sonner', () => ({ toast: { success: state.success, error: state.error } }));

import { BudgetSection } from './budget-section';

// jsdom has no pointer capture, which the Radix Select asks for.
Element.prototype.hasPointerCapture ??= () => false;

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <BudgetSection projectId="p1" />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  state.project = { budgetedAmount: '2500.00', budgetedHours: null, budgetCurrency: null };
  state.projectError = false;
  state.baselines = [];
  state.update.mockResolvedValue({ success: true });
});

describe('BudgetSection', () => {
  it('saves the amount, hours and currency', async () => {
    const user = mount();
    expect(screen.getByLabelText('Budget amount')).toHaveValue('2500');
    await user.type(screen.getByLabelText('Budgeted hours'), '80');
    await user.click(screen.getByRole('combobox', { name: 'Currency' }));
    await user.click(screen.getByRole('option', { name: 'USD' }));
    await user.click(screen.getByRole('button', { name: 'Save budget' }));

    await waitFor(() => expect(state.success).toHaveBeenCalledWith('Budget saved'));
    expect(state.update).toHaveBeenCalledWith('p1', { budgetedAmount: '2500', budgetedHours: '80', budgetCurrency: 'USD' });
  });

  it('does not send text that is not an amount', async () => {
    const user = mount();
    await user.type(screen.getByLabelText('Budgeted hours'), 'many');
    // Not while still typing.
    expect(screen.getByLabelText('Budgeted hours')).toHaveAttribute('aria-invalid', 'false');
    await user.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(screen.getByLabelText('Budgeted hours')).toHaveAttribute('aria-invalid', 'true');
    expect(state.update).not.toHaveBeenCalled();
  });

  it('flags the field on Enter too', async () => {
    const user = mount();
    await user.type(screen.getByLabelText('Budgeted hours'), 'x{Enter}');
    expect(screen.getByLabelText('Budgeted hours')).toHaveAttribute('aria-invalid', 'true');
    expect(state.update).not.toHaveBeenCalled();
  });

  it('shows why a save failed', async () => {
    state.update.mockResolvedValue({ success: false, error: 'No access' });
    const user = mount();
    await user.click(screen.getByRole('button', { name: 'Save budget' }));
    await waitFor(() => expect(state.error).toHaveBeenCalledWith('No access'));
  });

  it('locks what a baseline agreed and points to the change requests', () => {
    state.baselines = [{ version: 1, snapshot: { budgetedAmount: '2500.00', budgetedHours: '10', budgetCurrency: 'EUR' } }];
    mount();
    expect(screen.getByLabelText('Budget amount')).toBeDisabled();
    expect(screen.getByLabelText('Budgeted hours')).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Go to change requests' })).toHaveAttribute('href', '/weldflow/project/p1/governance/changes');
    expect(screen.queryByRole('button', { name: 'Save budget' })).toBeNull();
  });

  it('says when the budget cannot be loaded', () => {
    state.projectError = true;
    mount();
    expect(screen.getByText('The budget could not be loaded.')).toBeInTheDocument();
  });
});
