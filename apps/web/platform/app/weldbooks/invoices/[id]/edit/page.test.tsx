import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ query: {} as Record<string, unknown>, refetch: vi.fn() }));

vi.mock('@tanstack/react-router', async () => {
  const { RouteLink } = await import('../../components/test-utils');
  return { Link: RouteLink, useParams: () => ({ id: 'inv_1' }) };
});
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useAccountingInvoice: () => ({ isLoading: false, refetch: env.refetch, ...env.query }),
}));
// The form has its own tests.
vi.mock('../../components/invoice-form', () => ({
  InvoiceForm: ({ invoice }: { invoice?: { id: string } }) => <div data-testid="invoice-form">{invoice?.id}</div>,
}));

import EditInvoicePage from './page';
import { renderWithProviders } from '../../components/test-utils';

describe('EditInvoicePage', () => {
  beforeEach(() => env.refetch.mockReset());

  it('opens the form with the invoice', () => {
    env.query = { data: { data: { id: 'inv_1' } } };
    renderWithProviders(<EditInvoicePage />);
    expect(screen.getByTestId('invoice-form')).toHaveTextContent('inv_1');
  });

  it('shows no empty form when the invoice could not be loaded, but offers to try again', async () => {
    env.query = { data: undefined, isError: true };
    const user = userEvent.setup();
    renderWithProviders(<EditInvoicePage />);
    expect(screen.queryByTestId('invoice-form')).not.toBeInTheDocument();
    expect(screen.getByText('This invoice could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/weldbooks/invoices');
    await user.click(screen.getByRole('button'));
    expect(env.refetch).toHaveBeenCalledTimes(1);
  });
});
