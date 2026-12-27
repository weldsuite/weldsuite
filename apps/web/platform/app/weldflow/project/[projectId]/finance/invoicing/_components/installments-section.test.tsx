import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { setRuntimeConfig } from '@/lib/runtime-config';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/weldbooks-client', () => ({ weldbooksApi: api, setWeldbooksEntityId: vi.fn() }));
vi.mock('@/lib/router', async () => {
  const { HrefLink } = await import('@/app/weldbooks/invoices/components/test-utils');
  return { Link: HrefLink };
});
const permissions = vi.hoisted(() => ({ allowed: new Set<string>() }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissionsMaybe: () => ({ can: (permission: string) => permissions.allowed.has(permission) }),
}));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatMoney: (value: string | number | null | undefined, currency?: string | null) => `${currency} ${Number(value ?? 0).toFixed(2)}`,
    formatNumber: (value: string | number | null | undefined) => String(Number(value ?? 0)),
    formatDate: (value: string) => value,
  }),
}));
vi.mock('@/hooks/queries/use-project-control-queries', () => ({
  useProjectMilestones: () => ({ data: [{ id: 'mil_1', name: 'Design approved', dueDate: null, status: 'pending' }], isSuccess: true }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { InstallmentsSection } from './installments-section';
import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

const copy = en.flowFinance.installments;
const PATH = '/accounting-projects/prj_1/installments';

const row = (over: Record<string, unknown>) => ({
  amount: null,
  percentage: null,
  total: null,
  dueOn: null,
  milestoneId: null,
  milestone: null,
  status: 'planned',
  invoice: null,
  blockedReason: null,
  ...over,
});

const schedule = {
  projectId: 'prj_1',
  price: '10000.00',
  currency: 'EUR',
  customer: { contactId: 'pty_1', name: 'Acme' },
  isBillable: true,
  installments: [
    row({ id: 'pin_1', name: 'Start', percentage: '30.00', total: '3000.00', dueOn: '2026-01-05', status: 'invoiced', invoice: { id: 'inv_1', invoiceNumber: 'INV-7', status: 'sent' } }),
    row({ id: 'pin_2', name: 'Design', amount: '2000.00', total: '2000.00', milestoneId: 'mil_1', milestone: { id: 'mil_1', name: 'Design approved', dueOn: null, completed: true }, status: 'due', blockedReason: 'noCustomer' }),
  ],
};

const rowOf = async (name: string) => (await screen.findByRole('rowheader', { name: new RegExp(`^${name}`) })).closest('tr')!;

beforeEach(() => {
  polyfillRadixSelect();
  for (const fn of [...Object.values(api), toast.success, toast.error]) fn.mockReset();
  setRuntimeConfig({ backend: 'rust', modules: ['core', 'books'], unavailableFeatures: [] as string[] });
  permissions.allowed = new Set(['invoices:read', 'invoices:create', 'invoices:update', 'invoices:delete']);
  api.get.mockResolvedValue({ data: schedule });
});
afterEach(() => setRuntimeConfig(null));

describe('the installments of a project', () => {
  it('lists what is invoiced when, and what of the price is left', async () => {
    renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    const start = await rowOf('Start');
    expect(start).toHaveTextContent('EUR 3000.00');
    expect(start).toHaveTextContent('30% of the price');
    expect(start).toHaveTextContent('2026-01-05');
    expect(within(start).getByRole('link', { name: 'Invoice INV-7' })).toHaveAttribute('href', '/weldbooks/invoices/inv_1');
    // An invoiced installment can't be changed or invoiced again.
    expect(within(start).queryByRole('button')).not.toBeInTheDocument();

    const design = await rowOf('Design');
    expect(design).toHaveTextContent('When "Design approved" is completed');
    expect(design).toHaveTextContent(copy.status.due);
    expect(design).toHaveTextContent(copy.blocked.noCustomer);
    expect(screen.getByText(/EUR 5000\.00 is not in an installment yet/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(PATH);
  });

  it('adds a percentage at a milestone', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValue({ data: { id: 'pin_3' } });
    renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    await user.click(await screen.findByRole('button', { name: copy.add }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: copy.form.save }));
    expect(await within(dialog).findByText(copy.form.nameRequired)).toBeInTheDocument();
    expect(within(dialog).getByText(copy.form.dateRequired)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(copy.form.name), 'Delivery');
    await user.type(within(dialog).getByLabelText(copy.form.percentageLabel), '12,5');
    await user.click(within(dialog).getByRole('radio', { name: copy.form.milestone }));
    await user.click(within(dialog).getByRole('combobox', { name: copy.form.milestoneLabel }));
    await user.click(await screen.findByRole('option', { name: 'Design approved' }));
    await user.click(within(dialog).getByRole('button', { name: copy.form.save }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(PATH, { name: 'Delivery', percentage: '12.5', milestoneId: 'mil_1' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalledWith(copy.form.added);
  });

  it('changes and deletes an installment that is not invoiced', async () => {
    const user = userEvent.setup();
    api.put.mockResolvedValue({ data: { id: 'pin_2' } });
    renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    await user.click(within(await rowOf('Design')).getByRole('button', { name: copy.more.replace('{name}', 'Design') }));
    await user.click(await screen.findByRole('menuitem', { name: copy.edit }));
    const amount = await screen.findByLabelText(copy.form.amountLabel.replace('{currency}', 'EUR'));
    expect(amount).toHaveValue('2000');
    await user.clear(amount);
    await user.type(amount, '2500');
    await user.click(screen.getByRole('button', { name: copy.form.save }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith(`${PATH}/pin_2`, { name: 'Design', amount: '2500', milestoneId: 'mil_1' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(await rowOf('Design')).getByRole('button', { name: copy.more.replace('{name}', 'Design') }));
    await user.click(await screen.findByRole('menuitem', { name: copy.remove }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.remove }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`${PATH}/pin_2`));
  });

  it('makes the draft invoice now, and says so when it can’t', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValueOnce({ data: { id: 'inv_2' } }).mockRejectedValueOnce(new Error('no customer'));
    renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    const button = within(await rowOf('Design')).getByRole('button', { name: copy.invoiceNow });
    await user.click(button);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.invoiceCreated));
    expect(api.post).toHaveBeenCalledWith(`${PATH}/pin_2/invoice`, {});
    await user.click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.invoiceFailed));
  });

  it('sets and clears the price, and refuses one that isn’t a price', async () => {
    const user = userEvent.setup();
    api.put.mockResolvedValue({ data: schedule });
    renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    const price = await screen.findByLabelText('Project price (EUR)');
    const save = screen.getByRole('button', { name: copy.savePrice });
    expect(save).toBeDisabled();
    await user.clear(price);
    await user.type(price, 'ten');
    await user.click(save);
    expect(screen.getByText(copy.priceInvalid)).toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
    await user.clear(price);
    await user.click(save);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith(PATH, { price: null }));
  });

  it('shows a member who may only read invoices no actions', async () => {
    permissions.allowed = new Set(['invoices:read']);
    renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    await rowOf('Design');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('offers the first installment when there are none, and a retry when loading fails', async () => {
    api.get.mockResolvedValue({ data: { ...schedule, installments: [] } });
    const { unmount } = renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: copy.add })).toHaveLength(1);
    unmount();

    api.get.mockRejectedValue(new Error('boom'));
    renderWithProviders(<InstallmentsSection projectId="prj_1" />);
    expect(await screen.findByText(copy.loadFailed)).toBeInTheDocument();
  });
});
