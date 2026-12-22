import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergeTeamDto } from '@weldsuite/app-api-client/schemas/weldmerge';
import { TeamsSection } from './teams-section';

const tt = en.weldmerge.settings.teams;

const state = vi.hoisted(() => ({
  can: true,
  teams: { isLoading: false, isError: false, data: [] as unknown[], refetch: vi.fn() },
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.can }));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/hooks/queries/use-weldmerge-queries', () => ({
  useMergeTeams: () => state.teams,
  useCreateMergeTeam: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateMergeTeam: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteMergeTeam: () => ({ mutateAsync: state.remove, isPending: false }),
}));

function team(over: Partial<MergeTeamDto> & { id: string }): MergeTeamDto {
  return {
    key: 'PLAT',
    name: 'Platform',
    description: null,
    color: null,
    openIssueCount: 0,
    ...over,
  } as MergeTeamDto;
}

const ROW_MENU = 'Open row actions';

beforeEach(() => {
  state.can = true;
  state.teams = { isLoading: false, isError: false, data: [], refetch: vi.fn() };
  state.create = vi.fn().mockResolvedValue({});
  state.update = vi.fn().mockResolvedValue({});
  state.remove = vi.fn().mockResolvedValue(undefined);
  state.toast.error.mockReset();
});

describe('TeamsSection', () => {
  it('shows a loader while loading', () => {
    state.teams = { ...state.teams, isLoading: true };
    render(<TeamsSection />);
    expect(screen.queryByText(tt.title)).not.toBeInTheDocument();
  });

  it('offers a retry when loading fails', () => {
    state.teams = { ...state.teams, isError: true };
    render(<TeamsSection />);
    fireEvent.click(screen.getByRole('button', { name: en.weldmerge.retry }));
    expect(state.teams.refetch).toHaveBeenCalled();
  });

  it('keeps the table with headers and one line when empty', () => {
    render(<TeamsSection />);
    expect(screen.getByText(tt.empty)).toBeInTheDocument();
    expect(screen.getByText(tt.key)).toBeInTheDocument();
    expect(screen.getByText(tt.descriptionLabel)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: tt.new })).toHaveLength(1);
  });

  it('lists teams with key, description and open issue count', () => {
    state.teams.data = [
      team({ id: 'mtm_1', description: 'Core work', openIssueCount: 3, color: '#ff0000' }),
      team({ id: 'mtm_2', name: 'Web', key: 'WEB', openIssueCount: 1 }),
    ];
    render(<TeamsSection />);
    expect(screen.getByText('Platform')).toBeInTheDocument();
    expect(screen.getByText('PLAT')).toBeInTheDocument();
    expect(screen.getByText(/Core work/)).toHaveTextContent('3 open issues');
    expect(screen.getByText('1 open issue')).toBeInTheDocument();
  });

  it('has no add, edit or delete without permission', () => {
    state.can = false;
    state.teams.data = [team({ id: 'mtm_1' })];
    render(<TeamsSection />);
    expect(screen.queryByRole('button', { name: tt.new })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Platform' })).not.toBeInTheDocument();
  });

  it('creates a team, and refuses an invalid key', async () => {
    const user = userEvent.setup();
    render(<TeamsSection />);
    await user.click(screen.getByRole('button', { name: tt.new }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tt.create }));
    expect(await within(dialog).findByText(tt.keyRequired)).toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(tt.key), 'web');
    await user.type(within(dialog).getByLabelText(tt.name), 'Web');
    await user.click(within(dialog).getByRole('button', { name: tt.create }));
    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({ key: 'WEB', name: 'Web', description: null, color: '#6e56cf' }),
    );
  });

  it('closes the dialog from Cancel', async () => {
    const user = userEvent.setup();
    render(<TeamsSection />);
    await user.click(screen.getByRole('button', { name: tt.new }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows the key taken message on a 409 and a toast on other failures', async () => {
    const user = userEvent.setup();
    state.create = vi.fn().mockRejectedValueOnce({ isApiError: true, status: 409 }).mockRejectedValueOnce(new Error('boom'));
    render(<TeamsSection />);
    await user.click(screen.getByRole('button', { name: tt.new }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(tt.key), 'WEB');
    await user.type(within(dialog).getByLabelText(tt.name), 'Web');
    await user.click(within(dialog).getByRole('button', { name: tt.create }));
    expect(await within(dialog).findByText(tt.keyConflict)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: tt.create }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(tt.saveFailed));
  });

  it('edits a team from the row click and from the menu', async () => {
    const user = userEvent.setup();
    state.teams.data = [team({ id: 'mtm_1', description: 'Core work' })];
    render(<TeamsSection />);
    await user.click(screen.getByRole('button', { name: 'Platform' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue('Core work')).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(tt.name));
    await user.type(within(dialog).getByLabelText(tt.name), 'Platform 2');
    await user.click(within(dialog).getByRole('button', { name: tt.save }));
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({
        id: 'mtm_1',
        input: { key: 'PLAT', name: 'Platform 2', description: 'Core work', color: '#6e56cf' },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(tt.edit)).toBeInTheDocument();
  });

  it('deletes a team once confirmed', async () => {
    const user = userEvent.setup();
    state.teams.data = [team({ id: 'mtm_1' })];
    render(<TeamsSection />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.delete }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(tt.deleteTitle);
    fireEvent.click(within(dialog).getByRole('button', { name: en.common.actions.delete }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('mtm_1'));
  });

  it('explains a blocked delete and a failed one', async () => {
    const user = userEvent.setup();
    state.teams.data = [team({ id: 'mtm_1' })];
    state.remove = vi.fn().mockRejectedValueOnce({ isApiError: true, status: 409 }).mockRejectedValueOnce(new Error('boom'));
    render(<TeamsSection />);
    for (const expected of [tt.deleteBlocked, tt.deleteFailed]) {
      await user.click(screen.getByRole('button', { name: ROW_MENU }));
      await user.click(await screen.findByRole('menuitem', { name: en.common.actions.delete }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: en.common.actions.delete }));
      await waitFor(() => expect(state.toast.error).toHaveBeenLastCalledWith(expected));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }
  });
});
