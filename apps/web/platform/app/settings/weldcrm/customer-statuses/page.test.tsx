import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { CustomerStatus } from '@weldsuite/core-api-client/schemas/customer-statuses';
import { installPointerPolyfills } from '@/app/weldbooks/banking/feeds/test-support';

const mocks = vi.hoisted(() => ({
  statuses: [] as CustomerStatus[],
  update: vi.fn(),
  remove: vi.fn(),
}));

// `crm.customerStatus.*` paths read from the English locale.
vi.mock('@weldsuite/i18n/client', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const read = (path: string) =>
    path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], english);
  return { useTranslations: () => (path: string) => String(read(path) ?? path) };
});
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/queries/use-weldcrm-customer-statuses', async (importOriginal) => {
  const mutation = (fn: ReturnType<typeof vi.fn>) => ({ mutate: fn, mutateAsync: fn, isPending: false });
  return {
    ...(await importOriginal<typeof import('@/hooks/queries/use-weldcrm-customer-statuses')>()),
    useCustomerStatusesQuery: () => ({ data: { data: mocks.statuses }, isLoading: false }),
    useCreateCustomerStatusMutation: () => mutation(vi.fn()),
    useUpdateCustomerStatusMutation: () => mutation(mocks.update),
    useDeleteCustomerStatusMutation: () => mutation(mocks.remove),
    useReorderCustomerStatusesMutation: () => mutation(vi.fn()),
  };
});

import CustomerStatusesPage from './page';

const ts = en.crm.settings.customerStatuses;

function status(id: string, name: string, slug: string, sortOrder: number): CustomerStatus {
  return {
    id,
    name,
    slug,
    color: 'blue',
    sortOrder,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

function rowOf(text: string): HTMLElement {
  const row = screen.getByText(text).closest('tr');
  if (!row) throw new Error(`No row for ${text}`);
  return row;
}

describe('CustomerStatusesPage', () => {
  beforeAll(installPointerPolyfills);

  beforeEach(() => {
    mocks.update.mockReset().mockResolvedValue({ data: {} });
    mocks.remove.mockReset();
    mocks.statuses = [
      status('ccst_onhold', 'On hold', 'on_hold', 0),
      status('ccst_active', 'Active', 'active', -4),
      status('ccst_prospect', 'Lead in', 'prospect', -5),
    ];
  });

  it("lists the workspace's statuses in its order, the built-in ones marked", () => {
    render(<CustomerStatusesPage />);

    // Sortable rows take dnd-kit's role, so they're read as table rows.
    const names = Array.from(document.querySelectorAll('tbody tr'), (row) => row.querySelector('td')?.textContent);
    expect(names).toEqual(['Lead in', en.crm.customerStatus.active, 'On hold']);
    expect(within(rowOf('Lead in')).getByText(ts.builtInBadge)).toBeInTheDocument();
    expect(within(rowOf('On hold')).getByText(en.settings.weldcrm.customBadge)).toBeInTheDocument();
  });

  it('says so when the workspace deleted every status', () => {
    mocks.statuses = [];
    render(<CustomerStatusesPage />);
    expect(screen.getByText(ts.emptyState)).toBeInTheDocument();
  });

  it('leaves an unchanged name out of the update, so a built-in status stays translated', async () => {
    const user = userEvent.setup();
    render(<CustomerStatusesPage />);

    await user.click(within(rowOf(en.crm.customerStatus.active)).getByRole('button', { name: en.settings.weldcrm.customerStatuses.openMenu }));
    await user.click(await screen.findByRole('menuitem', { name: en.settings.weldcrm.customerStatuses.menuEdit }));
    await user.click(await screen.findByRole('button', { name: ts.form.save }));

    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledWith({ id: 'ccst_active', data: { slug: 'active', color: 'blue' } });
  });

  it('deletes a built-in status after asking', async () => {
    const user = userEvent.setup();
    render(<CustomerStatusesPage />);

    await user.click(within(rowOf('Lead in')).getByRole('button', { name: en.settings.weldcrm.customerStatuses.openMenu }));
    await user.click(await screen.findByRole('menuitem', { name: en.settings.weldcrm.customerStatuses.menuDelete }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Lead in');
    await user.click(within(dialog).getByRole('button', { name: ts.deleteDialog.confirm }));

    expect(mocks.remove).toHaveBeenCalledWith('ccst_prospect', expect.anything());
  });
});
