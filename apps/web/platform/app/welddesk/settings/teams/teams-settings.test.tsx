/**
 * The teams settings page: the list (framed table that keeps its header when
 * empty), the summary line, the on/off switch, the row menu and its
 * permissions.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskTeam } from '@/hooks/queries/use-desk-routing-queries';

const state = vi.hoisted(() => ({
  teams: undefined as unknown[] | undefined,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  perms: new Set<string>(['departments:create', 'departments:update', 'departments:delete']),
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
vi.mock('@/hooks/queries/use-desk-routing-queries', () => ({
  useDeskTeams: () => ({
    data: state.teams,
    isLoading: state.isLoading,
    isError: state.isError,
    refetch: state.refetch,
  }),
  useDeskTeamMembers: () => ({
    data: [{ memberId: 'mem_a', userId: 'user_a', name: 'Alice', email: 'a@acme.test', status: 'ACTIVE' }],
  }),
  useUpdateDeskTeam: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteDeskTeam: () => ({ mutateAsync: state.remove, isPending: false }),
}));
vi.mock('./team-editor', () => ({
  TeamEditor: ({ open, team }: { open: boolean; team: { name: string } | null }) =>
    open ? <div data-testid="team-editor">{team ? `editing ${team.name}` : 'new team'}</div> : null,
}));

import { TeamsSettings } from './teams-settings';

const t = en.helpdesk.teamsSettings;
const ROW_MENU = 'Open row actions';

const team = (id: string, extra: Partial<DeskTeam> = {}): DeskTeam => ({
  id,
  createdAt: '2026-01-01T00:00:00.000Z',
  name: `Team ${id}`,
  description: null,
  managerId: null,
  managerName: null,
  agentIds: [],
  escalationRules: [],
  isActive: true,
  sortOrder: 0,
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
  state.perms = new Set(['departments:create', 'departments:update', 'departments:delete']);
  state.refetch.mockReset();
  state.update.mockReset().mockResolvedValue({});
  state.remove.mockReset().mockResolvedValue(undefined);
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  state.teams = [
    team('a', {
      name: 'Tier 1',
      agentIds: ['user_a', 'user_b'],
      managerId: 'mem_a',
      managerName: 'Stale name',
      escalationRules: [
        { condition: 'sla_breach', afterMinutes: 30, escalateTo: 'manager' },
      ] as DeskTeam['escalationRules'],
    }),
    team('b', { name: 'Tier 2', isActive: false, agentIds: ['user_a'], managerId: 'mem_gone', managerName: 'Carol' }),
    team('c', { name: 'Empty team' }),
  ];
});

afterEach(() => cleanup());

describe('the teams list', () => {
  it('keeps the table with its headers and one muted line when there are no teams', () => {
    state.teams = [];
    render(<TeamsSettings />);
    expect(screen.getByText(t.empty.title)).toBeInTheDocument();
    expect(screen.getByText(t.list.columns.team)).toBeInTheDocument();
    expect(screen.getByText(t.list.columns.active)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.newTeam })).toBeInTheDocument();
  });

  it('treats a list that has not arrived as empty', () => {
    state.teams = undefined;
    render(<TeamsSettings />);
    expect(screen.getByText(t.empty.title)).toBeInTheDocument();
  });

  it('shows a skeleton while loading and an error with retry when it fails', () => {
    state.isLoading = true;
    const { unmount } = render(<TeamsSettings />);
    expect(screen.getByTestId('list-skeleton')).toBeInTheDocument();
    unmount();

    state.isLoading = false;
    state.isError = true;
    render(<TeamsSettings />);
    expect(screen.getByText(t.loadError)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('summarises each team: position, members, manager and escalations', () => {
    render(<TeamsSettings />);
    const rows = screen.getAllByTestId('team-row');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Tier 1')).toBeInTheDocument();
    // The manager's current name comes from the members list, not the stored one.
    expect(within(rows[0]!).getByText('2 members · Manager: Alice · 1 escalation rule')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('1 member · Manager: Carol')).toBeInTheDocument();
    expect(within(rows[2]!).getByText(t.list.noMembers)).toBeInTheDocument();
    expect(screen.getAllByTitle(t.list.orderTitle).map((el) => el.textContent)).toEqual(['1', '2', '3']);
    expect(screen.getByRole('switch', { name: 'Turn Tier 2 on or off' })).not.toBeChecked();
  });
});

describe('switching a team', () => {
  it('turns a team on and says so', async () => {
    render(<TeamsSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Tier 2 on or off' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'b', isActive: true }));
    expect(toast.success).toHaveBeenCalledWith('Tier 2 is active');
  });

  it('turns a team off and says so', async () => {
    render(<TeamsSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Tier 1 on or off' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'a', isActive: false }));
    expect(toast.success).toHaveBeenCalledWith('Tier 1 is inactive');
  });

  it('says so when it cannot be saved', async () => {
    state.update.mockRejectedValueOnce(new Error('boom'));
    render(<TeamsSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Tier 1 on or off' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t.toast.saveFailed));
  });
});

describe('the row menu', () => {
  it('opens the editor from Edit and from a click on the row', async () => {
    render(<TeamsSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    expect(await screen.findByText('editing Tier 1')).toBeInTheDocument();
    cleanup();

    render(<TeamsSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Tier 2' }));
    expect(await screen.findByText('editing Tier 2')).toBeInTheDocument();
  });

  it('opens an empty editor from the new team button', async () => {
    render(<TeamsSettings />);
    fireEvent.click(screen.getByTestId('team-new'));
    expect(await screen.findByText('new team')).toBeInTheDocument();
  });

  it('deletes a team after confirming', async () => {
    render(<TeamsSettings />);
    const user = await openRowMenu(1);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    expect(await screen.findByText(t.delete.title)).toBeInTheDocument();
    expect(screen.getByText(t.delete.description.replace('{name}', 'Tier 2'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t.delete.confirm }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('b'));
    expect(toast.success).toHaveBeenCalledWith(t.toast.deleted);
    await waitFor(() => expect(screen.queryByText(t.delete.title)).not.toBeInTheDocument());
  });

  it('keeps the dialog open when the delete fails', async () => {
    state.remove.mockRejectedValueOnce(new Error('boom'));
    render(<TeamsSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    fireEvent.click(await screen.findByRole('button', { name: t.delete.confirm }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t.toast.deleteFailed));
    expect(screen.getByText(t.delete.title)).toBeInTheDocument();
  });

  it('can be cancelled without deleting', async () => {
    render(<TeamsSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: t.delete.confirm }));
    fireEvent.click(await screen.findByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByText(t.delete.title)).not.toBeInTheDocument());
    expect(state.remove).not.toHaveBeenCalled();
  });
});

describe('permissions', () => {
  it('without departments:update a team cannot be edited or switched, but may still be deleted', async () => {
    state.perms = new Set(['departments:delete']);
    render(<TeamsSettings />);
    expect(screen.queryByTestId('team-new')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Tier 1' })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Turn Tier 1 on or off' })).toBeDisabled();
    await openRowMenu(0);
    expect(screen.queryByRole('menuitem', { name: en.common.actions.edit })).not.toBeInTheDocument();
    expect(await screen.findByRole('menuitem', { name: t.delete.confirm })).toBeInTheDocument();
  });

  it('without delete or update permission there is no row menu at all', () => {
    state.perms = new Set();
    render(<TeamsSettings />);
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
  });
});
