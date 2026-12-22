/**
 * The SLA policies settings page: the list (framed table that keeps its
 * header when empty), the summary line, the on/off switch, the row menu and
 * its permissions.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskSlaPolicy } from '@/hooks/queries/use-desk-sla-queries';

const state = vi.hoisted(() => ({
  policies: undefined as unknown[] | undefined,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  perms: new Set<string>(['slas:create', 'slas:update', 'slas:delete']),
  update: vi.fn<(input: Record<string, unknown>) => Promise<unknown>>(),
  remove: vi.fn<(id: string) => Promise<unknown>>(),
}));

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/app/settings/apps/skeletons', () => ({
  SettingsTabListSkeleton: () => <div data-testid="list-skeleton" />,
}));
vi.mock('@/hooks/queries/use-desk-sla-queries', () => ({
  useDeskSlaPolicies: () => ({
    data: state.policies,
    isLoading: state.isLoading,
    isError: state.isError,
    refetch: state.refetch,
  }),
  useUpdateDeskSla: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteDeskSla: () => ({ mutateAsync: state.remove, isPending: false }),
}));
vi.mock('./sla-policy-editor', () => ({
  SlaPolicyEditor: ({ open, policy }: { open: boolean; policy: { name: string } | null }) =>
    open ? <div data-testid="sla-editor">{policy ? `editing ${policy.name}` : 'new policy'}</div> : null,
}));

import { SlaPoliciesSettings } from './sla-policies-settings';

const t = en.helpdesk.slaPolicies;
const ROW_MENU = 'Open row actions';

const policy = (id: string, extra: Partial<DeskSlaPolicy> = {}): DeskSlaPolicy => ({
  id,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  name: `Policy ${id}`,
  description: null,
  isActive: true,
  isDefault: false,
  priority: 0,
  conditions: [],
  firstResponseTime: [],
  updateTime: [],
  resolutionTime: [],
  reminders: [],
  operationalHours: 'business',
  businessHours: null,
  ...extra,
});

async function openRowMenu(index: number) {
  const user = userEvent.setup();
  await user.click(screen.getAllByRole('button', { name: ROW_MENU })[index]!);
  return user;
}

beforeEach(() => {
  state.isLoading = false;
  state.isError = false;
  state.perms = new Set(['slas:create', 'slas:update', 'slas:delete']);
  state.refetch.mockReset();
  state.update.mockReset().mockResolvedValue({});
  state.remove.mockReset().mockResolvedValue(undefined);
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  state.policies = [
    policy('a', {
      name: 'Standard',
      isDefault: true,
      firstResponseTime: [{ priority: 'medium', time: 90 }],
      resolutionTime: [{ priority: 'medium', time: 120 }],
    }),
    policy('b', {
      name: 'Premium',
      isActive: false,
      conditions: [{ field: 'priority', operator: 'equals', value: 'high' }],
      firstResponseTime: [{ priority: 'high', time: 15 }, { priority: 'medium', time: 45 }],
      operationalHours: '24x7',
    }),
    policy('c', {
      name: 'Own hours',
      operationalHours: 'business',
      businessHours: { timezone: 'Europe/Amsterdam' },
    }),
    policy('d', { name: 'Custom', operationalHours: 'custom' }),
  ];
});

afterEach(() => cleanup());

describe('the policies list', () => {
  it('keeps the table with its headers and one muted line when there are no policies', () => {
    state.policies = [];
    render(<SlaPoliciesSettings />);
    expect(screen.getByText(t.empty.title)).toBeInTheDocument();
    expect(screen.getByText(t.list.columns.policy)).toBeInTheDocument();
    expect(screen.getByText(t.list.columns.active)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.newPolicy })).toBeInTheDocument();
    expect(screen.getByText(t.appliesNote)).toBeInTheDocument();
  });

  it('treats a list that has not arrived as empty', () => {
    state.policies = undefined;
    render(<SlaPoliciesSettings />);
    expect(screen.getByText(t.empty.title)).toBeInTheDocument();
  });

  it('shows a skeleton while loading and an error with retry when it fails', () => {
    state.isLoading = true;
    const { unmount } = render(<SlaPoliciesSettings />);
    expect(screen.getByTestId('list-skeleton')).toBeInTheDocument();
    unmount();

    state.isLoading = false;
    state.isError = true;
    render(<SlaPoliciesSettings />);
    expect(screen.getByText(t.loadError)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('summarises each policy: what it matches, its medium targets and its hours', () => {
    render(<SlaPoliciesSettings />);
    const rows = screen.getAllByTestId('sla-policy-row');
    expect(rows).toHaveLength(4);
    expect(within(rows[0]!).getByText('Standard')).toBeInTheDocument();
    expect(within(rows[0]!).getByText(t.list.defaultBadge)).toBeInTheDocument();
    expect(
      within(rows[0]!).getByText(
        `${t.list.fallback} · First response 1h 30m · Resolution 2h · ${t.hours.options.workspace.title}`,
      ),
    ).toBeInTheDocument();
    expect(
      within(rows[1]!).getByText(`1 conditions · First response 45m · ${t.hours.options.always.title}`),
    ).toBeInTheDocument();
    expect(within(rows[1]!).queryByText(t.list.defaultBadge)).not.toBeInTheDocument();
    expect(
      within(rows[2]!).getByText(`${t.list.matchesAll} · ${t.hours.options.custom.title}`),
    ).toBeInTheDocument();
    expect(within(rows[3]!).getByText(`${t.list.matchesAll} · ${t.hours.options.custom.title}`)).toBeInTheDocument();
    expect(screen.getAllByTitle(t.list.orderTitle).map((el) => el.textContent)).toEqual(['1', '2', '3', '4']);
  });
});

describe('switching a policy', () => {
  it('turns a policy on and says so', async () => {
    render(<SlaPoliciesSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Active: Premium' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'b', isActive: true }));
    expect(toast.success).toHaveBeenCalledWith('Premium is now active');
  });

  it('turns a policy off and says so', async () => {
    render(<SlaPoliciesSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Active: Standard' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'a', isActive: false }));
    expect(toast.success).toHaveBeenCalledWith('Standard is now inactive');
  });

  it('says so when it cannot be saved', async () => {
    state.update.mockRejectedValueOnce(new Error('boom'));
    render(<SlaPoliciesSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Active: Standard' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t.toast.saveFailed));
  });
});

describe('the row menu', () => {
  it('opens the editor from Edit and from a click on the row', async () => {
    render(<SlaPoliciesSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    expect(await screen.findByText('editing Standard')).toBeInTheDocument();
    cleanup();

    render(<SlaPoliciesSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Premium' }));
    expect(await screen.findByText('editing Premium')).toBeInTheDocument();
  });

  it('opens an empty editor from the new policy button', async () => {
    render(<SlaPoliciesSettings />);
    fireEvent.click(screen.getByTestId('sla-policy-new'));
    expect(await screen.findByText('new policy')).toBeInTheDocument();
  });

  it('deletes a policy after confirming', async () => {
    render(<SlaPoliciesSettings />);
    const user = await openRowMenu(1);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    expect(await screen.findByText(t.delete.title)).toBeInTheDocument();
    expect(screen.getByText(t.delete.description.replace('{name}', 'Premium'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t.delete.confirm }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('b'));
    expect(toast.success).toHaveBeenCalledWith(t.toast.deleted);
    await waitFor(() => expect(screen.queryByText(t.delete.title)).not.toBeInTheDocument());
  });

  it('keeps the dialog open when the delete fails', async () => {
    state.remove.mockRejectedValueOnce(new Error('boom'));
    render(<SlaPoliciesSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    fireEvent.click(await screen.findByRole('button', { name: t.delete.confirm }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t.toast.deleteFailed));
    expect(screen.getByText(t.delete.title)).toBeInTheDocument();
  });

  it('can be cancelled without deleting', async () => {
    render(<SlaPoliciesSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    fireEvent.click(await screen.findByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByText(t.delete.title)).not.toBeInTheDocument());
    expect(state.remove).not.toHaveBeenCalled();
  });
});

describe('permissions', () => {
  it('without slas:update a policy cannot be edited or switched, but may still be deleted', async () => {
    state.perms = new Set(['slas:delete']);
    render(<SlaPoliciesSettings />);
    expect(screen.queryByTestId('sla-policy-new')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Standard' })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Active: Standard' })).toBeDisabled();
    await openRowMenu(0);
    expect(screen.queryByRole('menuitem', { name: en.common.actions.edit })).not.toBeInTheDocument();
    expect(await screen.findByRole('menuitem', { name: t.delete.confirm })).toBeInTheDocument();
  });

  it('without delete or update permission there is no row menu at all', () => {
    state.perms = new Set();
    render(<SlaPoliciesSettings />);
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
  });
});
