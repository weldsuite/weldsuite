import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  tab: undefined as string | undefined,
  navigate: vi.fn(),
  settings: { data: undefined as unknown, isLoading: false },
  timezones: { data: undefined as unknown },
  updateSettings: vi.fn(),
  team: { data: undefined as unknown, isLoading: false },
  createMember: vi.fn(),
  updateMember: vi.fn(),
  deleteMember: vi.fn(),
  directory: { data: undefined as unknown, isLoading: false },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  useSearch: () => ({ tab: m.tab }),
  useNavigate: () => m.navigate,
}));
vi.mock('sonner', () => ({ toast: { success: m.toastSuccess, error: m.toastError } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/queries/use-social-queries', () => ({
  useSocialSettings: () => m.settings,
  useSocialTimezones: () => m.timezones,
  useUpdateSocialSettings: () => ({ mutateAsync: m.updateSettings, isPending: false }),
  useSocialTeam: () => m.team,
  useCreateSocialTeamMember: () => ({ mutateAsync: m.createMember, isPending: false }),
  useUpdateSocialTeamMember: () => ({ mutateAsync: m.updateMember, isPending: false }),
  useDeleteSocialTeamMember: () => ({ mutate: m.deleteMember, isPending: false }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceMemberDirectory: () => m.directory }));
// Radix Select needs pointer APIs jsdom lacks: use a native select with the same props.
vi.mock('@weldsuite/ui/components/select', async () => {
  const React = await import('react');
  const Ctx = React.createContext<{ value?: string; onValueChange?: (v: string) => void }>({});
  return {
    Select: ({ value, onValueChange, children }: { value?: string; onValueChange?: (v: string) => void; children: React.ReactNode }) => (
      <Ctx.Provider value={{ value, onValueChange }}>{children}</Ctx.Provider>
    ),
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => {
      const ctx = React.useContext(Ctx);
      return (
        <select aria-label="select" value={ctx.value ?? ''} onChange={(e) => ctx.onValueChange?.(e.target.value)}>
          <option value="" />
          {children}
        </select>
      );
    },
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
  };
});

import WeldSocialSettingsPage from './page';
import { SocialGeneralSettings } from './general-section';
import { SocialTeamSettings } from './team-section';

const ts = en.social;

describe('WeldSocial settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.tab = undefined;
    m.settings = { data: { data: {} }, isLoading: false };
    m.timezones = { data: { data: [] } };
    m.team = { data: { data: [] }, isLoading: false };
  });

  it('opens on the general tab and navigates to the team tab', async () => {
    render(<WeldSocialSettingsPage />);
    expect(screen.getByText(ts.settings.general)).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    expect(m.navigate).toHaveBeenCalledWith({ to: '/settings/apps/social', search: { tab: 'team' } });
  });

  it('drops the search param when going back to general', async () => {
    m.tab = 'team';
    render(<WeldSocialSettingsPage />);
    expect(screen.getByText(ts.team.inviteMember)).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /general/i }));
    expect(m.navigate).toHaveBeenCalledWith({ to: '/settings/apps/social', search: {} });
  });

  it('falls back to general for an unknown tab', () => {
    m.tab = 'bogus';
    render(<WeldSocialSettingsPage />);
    expect(screen.getByText(ts.settings.general)).toBeTruthy();
  });
});

describe('WeldSocial general settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.settings = {
      data: { data: { defaultTimezone: 'Europe/Amsterdam', defaultApprovalRequired: true, hashtagSuggestions: true, linkShortening: false } },
      isLoading: false,
    };
    m.timezones = { data: { data: ['Europe/Amsterdam', 'America/New_York'] } };
    m.updateSettings.mockResolvedValue({});
  });

  it('shows a spinner while loading', () => {
    m.settings = { data: undefined, isLoading: true };
    render(<SocialGeneralSettings />);
    expect(screen.queryByText(ts.settings.general)).toBeNull();
  });

  it('loads the saved defaults into the form', async () => {
    render(<SocialGeneralSettings />);
    await waitFor(() => expect(screen.getByLabelText(ts.settings.requireApproval).getAttribute('aria-checked')).toBe('true'));
    // No toggle for the settings nothing reads.
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect((screen.getByLabelText('select') as HTMLSelectElement).value).toBe('Europe/Amsterdam');
  });

  it('saves the changed timezone and checkboxes and toasts', async () => {
    render(<SocialGeneralSettings />);
    await waitFor(() => expect(screen.getByLabelText(ts.settings.requireApproval).getAttribute('aria-checked')).toBe('true'));
    fireEvent.change(screen.getByLabelText('select'), { target: { value: 'America/New_York' } });
    await userEvent.click(screen.getByLabelText(ts.settings.requireApproval));
    await userEvent.click(screen.getByRole('button', { name: ts.actions.save }));
    // The stored settings the screen no longer shows are left out, so the server keeps them.
    await waitFor(() =>
      expect(m.updateSettings).toHaveBeenCalledWith({
        defaultTimezone: 'America/New_York',
        defaultApprovalRequired: false,
      }),
    );
    expect(m.toastSuccess).toHaveBeenCalledWith(ts.messages.settingsSaved);
  });

  it('toasts the failure with its detail when saving fails', async () => {
    m.updateSettings.mockRejectedValue(new Error('server said no'));
    render(<SocialGeneralSettings />);
    await waitFor(() => expect(screen.getByLabelText(ts.settings.requireApproval).getAttribute('aria-checked')).toBe('true'));
    await userEvent.click(screen.getByLabelText(ts.settings.requireApproval));
    await userEvent.click(screen.getByRole('button', { name: ts.actions.save }));
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith(ts.messages.settingsSaveFailed, { description: 'server said no' }));
  });
});

describe('WeldSocial team settings', () => {
  const members = [
    { id: 'm1', userId: 'user_ada', name: 'Ada', email: 'ada@example.com', role: 'admin' },
    { id: 'm2', userId: 'user_bob', name: '', email: 'bob@example.com', role: 'viewer' },
  ];
  const directory = [
    { userId: 'user_ada', name: 'Ada', email: 'ada@example.com', memberType: 'EMPLOYEE', status: 'ACTIVE' },
    { userId: 'user_cleo', name: 'Cleo', email: 'cleo@example.com', memberType: 'EMPLOYEE', status: 'ACTIVE' },
    { userId: 'user_dan', name: 'Dan', email: 'dan@example.com', memberType: 'EMPLOYEE', status: 'ACTIVE' },
    { userId: 'user_guest', name: 'Gus', email: 'gus@example.com', memberType: 'EXTERNAL_GUEST', status: 'ACTIVE' },
    { userId: 'user_gone', name: 'Gil', email: 'gil@example.com', memberType: 'EMPLOYEE', status: 'REMOVED' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    m.team = { data: { data: members }, isLoading: false };
    m.directory = { data: { data: directory }, isLoading: false };
    m.createMember.mockResolvedValue({});
    m.updateMember.mockResolvedValue({});
  });

  it('shows a spinner while loading', () => {
    m.team = { data: undefined, isLoading: true };
    render(<SocialTeamSettings />);
    expect(screen.queryByText(ts.team.title)).toBeNull();
  });

  it('shows the empty state', () => {
    m.team = { data: { data: [] }, isLoading: false };
    render(<SocialTeamSettings />);
    expect(screen.getByText(ts.team.noTeamMembers)).toBeTruthy();
  });

  it('lists members with their role', () => {
    render(<SocialTeamSettings />);
    expect(screen.getByText('Ada')).toBeTruthy();
    expect(screen.getByText('ada@example.com')).toBeTruthy();
    expect(screen.getByText('bob@example.com')).toBeTruthy();
    expect(screen.getByText(ts.team.roles.admin)).toBeTruthy();
    expect(screen.getByText(ts.team.roles.viewer)).toBeTruthy();
  });

  it('invites a workspace member with their userId and the chosen role', async () => {
    render(<SocialTeamSettings />);
    await userEvent.click(screen.getByRole('button', { name: ts.team.inviteMember }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: ts.actions.save }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.click(within(dialog).getByText('Cleo'));
    expect(save.disabled).toBe(false);
    fireEvent.change(within(dialog).getByLabelText('select'), { target: { value: 'manager' } });
    await userEvent.click(save);
    await waitFor(() =>
      expect(m.createMember).toHaveBeenCalledWith({ userId: 'user_cleo', name: 'Cleo', email: 'cleo@example.com', role: 'manager' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers only active members who are not in the team, and searches them', async () => {
    render(<SocialTeamSettings />);
    await userEvent.click(screen.getByRole('button', { name: ts.team.inviteMember }));
    const dialog = await screen.findByRole('dialog');
    const offered = () => within(dialog).getAllByRole('option').map((o) => o.textContent).filter((text) => text?.includes('@'));
    expect(offered()).toEqual(['Cleocleo@example.com', 'Dandan@example.com']);
    await userEvent.type(within(dialog).getByPlaceholderText('sweep.miscA.socialTeam.searchMembers'), 'dan@');
    expect(offered()).toEqual(['Dandan@example.com']);
  });

  it('edits only the role of a member', async () => {
    render(<SocialTeamSettings />);
    const card = screen.getByText('Ada').closest('[data-slot="card"]') as HTMLElement;
    await userEvent.click(within(card).getAllByRole('button')[0]!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(ts.team.changeRole)).toBeTruthy();
    expect(within(dialog).getByText('Ada')).toBeTruthy();
    expect(within(dialog).queryByPlaceholderText('sweep.miscA.socialTeam.searchMembers')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('select'), { target: { value: 'editor' } });
    await userEvent.click(within(dialog).getByRole('button', { name: ts.actions.save }));
    await waitFor(() => expect(m.updateMember).toHaveBeenCalledWith({ id: 'm1', role: 'editor' }));
  });

  it('keeps the dialog open and toasts when saving fails', async () => {
    m.createMember.mockRejectedValue(new Error('dup'));
    render(<SocialTeamSettings />);
    await userEvent.click(screen.getByRole('button', { name: ts.team.inviteMember }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByText('Cleo'));
    await userEvent.click(within(dialog).getByRole('button', { name: ts.actions.save }));
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith(ts.messages.teamMemberSaveFailed, { description: 'dup' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: ts.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('removes a member', async () => {
    render(<SocialTeamSettings />);
    const card = screen.getByText('Ada').closest('[data-slot="card"]') as HTMLElement;
    await userEvent.click(within(card).getAllByRole('button')[1]!);
    expect(m.deleteMember).toHaveBeenCalledWith('m1');
  });
});

describe('WeldSocial invite picker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.createMember.mockResolvedValue({});
  });

  async function openInvite() {
    render(<SocialTeamSettings />);
    await userEvent.click(screen.getByRole('button', { name: ts.team.inviteMember }));
    return screen.findByRole('dialog');
  }

  it('shows that members are loading', async () => {
    m.team = { data: undefined, isLoading: false };
    m.directory = { data: undefined, isLoading: true };
    const dialog = await openInvite();
    expect(within(dialog).getByText('sweep.miscA.socialTeam.loadingMembers')).toBeTruthy();
  });

  it('says when there is nobody to add', async () => {
    m.team = { data: { data: [] }, isLoading: false };
    m.directory = { data: { data: [] }, isLoading: false };
    const dialog = await openInvite();
    expect(within(dialog).getByText('sweep.miscA.socialTeam.noMembers')).toBeTruthy();
  });

  it('adds a member who has no name, or no email', async () => {
    m.team = { data: { data: [] }, isLoading: false };
    m.directory = {
      data: { data: [{ userId: 'user_mail', email: 'mail@example.com' }, { userId: 'user_bare' }] },
      isLoading: false,
    };
    const dialog = await openInvite();
    await userEvent.click(within(dialog).getByText('user_bare'));
    await userEvent.click(within(dialog).getByRole('button', { name: ts.actions.save }));
    await waitFor(() =>
      expect(m.createMember).toHaveBeenCalledWith({ userId: 'user_bare', name: undefined, email: undefined, role: 'editor' }),
    );
  });
});
