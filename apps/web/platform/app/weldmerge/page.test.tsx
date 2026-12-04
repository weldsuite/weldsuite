import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { MergeProviderAccountsDto } from '@weldsuite/app-api-client/schemas/weldmerge';
import WeldMergeInboxPage from './page';
import { makeAssignedIssue, makeReviewRequest } from './test-fixtures';

const state = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'nl',
  can: true,
  inbox: { isLoading: false, isError: false, isSuccess: true, data: [] as unknown[], refetch: vi.fn() },
  view: 'active',
  updateItem: vi.fn(),
  readAll: vi.fn(),
  authorize: vi.fn(),
  connections: { isSuccess: true, data: [{ id: 'mcn_1' }] as unknown[] },
  accounts: { isSuccess: true, data: {} as MergeProviderAccountsDto },
}));

/** The member's GitHub account: verified (signed in with GitHub) or only typed. */
function githubAccount(verified: boolean, githubSignIn = true): MergeProviderAccountsDto {
  return {
    github: 'octocat',
    githubSignIn,
    accounts: [
      { id: 'mpa_1', provider: 'github', host: null, login: 'octocat', verified, avatarUrl: null, displayName: null },
    ],
  };
}

const originalLocation = window.location;

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { nl: dutch } = await import('@weldsuite/i18n/locales/nl');
  return { useI18n: () => ({ t: state.locale === 'nl' ? dutch : english, language: state.locale }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.can, useCanAny: () => state.can }));
vi.mock('@/hooks/queries/use-weldmerge-sync-queries', () => ({
  useMergeInboxView: (view: string) => {
    state.view = view;
    return state.inbox;
  },
  useUpdateMergeInboxItem: () => ({ mutate: state.updateItem, isPending: false }),
  useMarkAllMergeInboxRead: () => ({ mutateAsync: state.readAll, isPending: false }),
  useMergeAccountAuthorizeUrl: () => ({ mutateAsync: state.authorize, isPending: false }),
}));
vi.mock('@/hooks/queries/use-weldmerge-queries', () => ({
  useMergeConnections: () => state.connections,
  useMyMergeAccounts: () => state.accounts,
  useUpdateMyMergeAccounts: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('./lib/use-members', () => ({
  useMergeMembers: () => ({ members: [], memberById: new Map(), currentUserId: 'user_1' }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

describe('WeldMerge inbox', () => {
  beforeEach(() => {
    state.locale = 'en';
    state.can = true;
    state.inbox = { isLoading: false, isError: false, isSuccess: true, data: [], refetch: vi.fn() };
    state.view = 'active';
    state.updateItem = vi.fn();
    state.readAll = vi.fn().mockResolvedValue({ updated: 2 });
    state.connections = { isSuccess: true, data: [{ id: 'mcn_1' }] };
    state.accounts = { isSuccess: true, data: githubAccount(true) };
    state.authorize = vi.fn().mockResolvedValue({ url: 'https://github.com/login/oauth/authorize?state=s1' });
    Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, assign: vi.fn() } });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  it('lists what needs the member and previews the selected item', () => {
    state.inbox.data = [makeReviewRequest(), makeAssignedIssue()];
    render(<WeldMergeInboxPage />);
    expect(screen.getByRole('heading', { name: en.weldmerge.inbox.title })).toBeTruthy();
    expect(screen.getByText('feat(weldflow): tab visibility per project')).toBeTruthy();
    expect(screen.getByText('Webhook retries drop events')).toBeTruthy();
    expect(screen.getByText(en.weldmerge.inbox.selectItem)).toBeTruthy();

    fireEvent.click(screen.getByText('feat(weldflow): tab visibility per project'));
    expect(screen.getByText(en.weldmerge.inbox.why.review_requested)).toBeTruthy();
    expect(screen.getByRole('link', { name: en.weldmerge.inbox.openPullRequest }).getAttribute('href')).toBe('/weldmerge/pull-requests/mpr_1');
    expect(screen.getByRole('link', { name: /Open on GitHub/ }).getAttribute('href')).toBe('https://github.com/weldsuite/weldsuite/pull/1466');
  });

  it('opens an assigned issue from its preview', () => {
    state.inbox.data = [makeAssignedIssue()];
    render(<WeldMergeInboxPage />);
    fireEvent.click(screen.getByText('Webhook retries drop events'));
    expect(screen.getByText(en.weldmerge.inbox.why.assigned)).toBeTruthy();
    expect(screen.getByRole('link', { name: en.weldmerge.inbox.openIssue }).getAttribute('href')).toBe('/weldmerge/issues/API-97');
  });

  it('points to the git providers when nothing is connected', () => {
    state.connections = { isSuccess: true, data: [] };
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(en.weldmerge.inbox.noConnectionTitle)).toBeTruthy();
    expect(screen.getByRole('link', { name: en.weldmerge.inbox.openProviders }).getAttribute('href')).toBe('/settings/apps/weldmerge');
  });

  it('shows the empty state when connected and nothing needs the member', () => {
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(en.weldmerge.inbox.emptyTitle)).toBeTruthy();
  });

  it('asks the member to sign in with GitHub, not to type a username, when they have none', async () => {
    state.accounts = { isSuccess: true, data: { github: null, githubSignIn: true, accounts: [] } };
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(en.weldmerge.inbox.connectGithubTitle)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: en.weldmerge.sync.accounts.signInWithGithub }));
    await waitFor(() =>
      expect(window.location.assign).toHaveBeenCalledWith('https://github.com/login/oauth/authorize?state=s1'),
    );
    expect(state.authorize).toHaveBeenCalledWith({ provider: 'github', returnTo: '/weldmerge' });
  });

  it('asks a member whose username was only typed to confirm it with GitHub', () => {
    state.accounts = { isSuccess: true, data: githubAccount(false) };
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(en.weldmerge.inbox.verifyGithubTitle)).toBeTruthy();
    expect(screen.getByText(/octocat was typed in/)).toBeTruthy();
    expect(screen.getByRole('button', { name: en.weldmerge.sync.accounts.signInWithGithub })).toBeTruthy();
  });

  it('falls back to typing a username on an install without GitHub sign-in', () => {
    state.accounts = { isSuccess: true, data: { github: null, githubSignIn: false, accounts: [] } };
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(en.weldmerge.inbox.usernameTitle)).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.weldmerge.sync.accounts.signInWithGithub })).toBeNull();
  });

  it('does not ask a typed username to be confirmed on an install without GitHub sign-in', () => {
    state.accounts = { isSuccess: true, data: githubAccount(false, false) };
    render(<WeldMergeInboxPage />);
    expect(screen.queryByText(en.weldmerge.inbox.verifyGithubTitle)).toBeNull();
  });

  it('asks nothing once GitHub confirmed the account', () => {
    render(<WeldMergeInboxPage />);
    expect(screen.queryByText(en.weldmerge.inbox.usernameTitle)).toBeNull();
    expect(screen.queryByText(en.weldmerge.inbox.connectGithubTitle)).toBeNull();
    expect(screen.queryByText(en.weldmerge.inbox.verifyGithubTitle)).toBeNull();
  });

  it('shows an error with a retry when the inbox fails to load', () => {
    state.inbox = { isLoading: false, isError: true, isSuccess: false, data: [], refetch: vi.fn() };
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(en.weldmerge.loadFailed)).toBeTruthy();
  });

  it('marks an unread item read when it is opened, and leaves a read one alone', () => {
    state.inbox.data = [makeReviewRequest(), makeAssignedIssue({ read: true })];
    render(<WeldMergeInboxPage />);
    fireEvent.click(screen.getByText('Webhook retries drop events'));
    expect(state.updateItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('feat(weldflow): tab visibility per project'));
    expect(state.updateItem).toHaveBeenCalledWith(
      { itemKey: 'review_requested:mpr_1', input: { read: true } },
      expect.anything(),
    );
  });

  it('shows unread items bold with a dot and read ones muted', () => {
    state.inbox.data = [makeReviewRequest(), makeAssignedIssue({ read: true })];
    render(<WeldMergeInboxPage />);
    expect(screen.getAllByRole('img', { name: en.weldmerge.sync.inbox.unread })).toHaveLength(1);
    expect(screen.getByText('feat(weldflow): tab visibility per project').className).toContain('font-semibold');
    expect(screen.getByText('Webhook retries drop events').className).toContain('text-muted-foreground');
  });

  it('marks everything read, and disables the action when nothing is unread', async () => {
    state.inbox.data = [makeReviewRequest()];
    const { unmount } = render(<WeldMergeInboxPage />);
    fireEvent.click(screen.getByRole('button', { name: en.weldmerge.sync.inbox.markAllRead }));
    await waitFor(() => expect(state.readAll).toHaveBeenCalledTimes(1));
    unmount();

    state.inbox.data = [makeReviewRequest({ read: true })];
    render(<WeldMergeInboxPage />);
    expect((screen.getByRole('button', { name: en.weldmerge.sync.inbox.markAllRead }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a snooze date on a snoozed row and has a menu per row', () => {
    state.inbox.data = [makeReviewRequest({ snoozedUntil: '2026-11-12T08:00:00.000Z' })];
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(/Snoozed until/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: en.weldmerge.sync.inbox.actions })).toHaveLength(1);
  });

  it('renders in Dutch', () => {
    state.locale = 'nl';
    state.inbox.data = [makeReviewRequest()];
    render(<WeldMergeInboxPage />);
    expect(screen.getByText(nl.weldmerge.inbox.description)).toBeTruthy();
    expect(screen.getByText(new RegExp(nl.weldmerge.inbox.kinds.review_requested))).toBeTruthy();
  });
});
