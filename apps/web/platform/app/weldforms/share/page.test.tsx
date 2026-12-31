import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FormDetail, FormInvitation } from '@weldsuite/app-api-client/schemas/weldforms';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  form: undefined as unknown,
  invitations: [] as unknown[],
  stats: undefined as unknown,
  useFormInvitations: vi.fn(),
  remind: vi.fn(),
  revoke: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => m.navigate,
  useSearch: () => m.search,
  useParams: () => ({ formId: 'form_1' }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: locale, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/i18n/use-preferred-date-time', () => ({ usePreferredDateTime: () => ({ date: (value: string) => value.slice(0, 10) }) }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/queries/use-weldforms-queries', () => ({
  useForm: () => ({ data: m.form, isLoading: false, error: null, refetch: vi.fn() }),
  useFormDomainsConfig: () => ({ data: { available: false } }),
  useFormDomains: () => ({ data: undefined }),
  useSetFormPath: () => ({ mutateAsync: vi.fn(), isPending: false }),
  formDomainErrorCode: () => null,
}));
vi.mock('@/hooks/queries/use-weldforms-results-queries', () => ({
  saveBlob: vi.fn(),
  useFormInvitations: (...args: unknown[]) => {
    m.useFormInvitations(...args);
    return { invitations: m.invitations, isLoading: false, error: null, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(), refetch: vi.fn() };
  },
  useFormInvitationStats: () => ({ data: m.stats }),
  useRemindInvitations: () => ({ mutateAsync: m.remind, isPending: false }),
  useRevokeInvitation: () => ({ mutateAsync: m.revoke, isPending: false }),
}));
vi.mock('./invite-dialog', () => ({ InviteDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="invite" /> : null) }));

import ShareTabPage from './page';

const ts = en.weldformsResults.share;
const LINK = 'https://forms.example.test/f/abc123';

function makeForm(over: Partial<FormDetail> = {}, send = true): FormDetail {
  return {
    id: 'form_1',
    title: 'Contact us',
    status: 'published',
    publicId: 'abc123',
    publicUrl: LINK,
    path: null,
    respondentMode: 'anyone',
    moderation: null,
    definition: { hidden: [{ name: 'campaign' }], blocks: [] },
    permissions: { send, publish: true },
    ...over,
  } as unknown as FormDetail;
}

function invitation(over: Partial<FormInvitation>): FormInvitation {
  return { id: 'inv_1', email: 'ann@example.test', name: 'Ann', status: 'sent', sentAt: '2026-12-01T10:00:00Z', openedAt: null, startedAt: null, completedAt: null, remindersSent: 0, lastRemindedAt: null, ...over } as unknown as FormInvitation;
}

/** Opens a section the way its link does: with `?section=`. */
function open(section?: string) {
  m.search = section ? { section } : {};
  return render(<ShareTabPage />);
}

describe('Share tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.form = makeForm();
    m.invitations = [];
    m.stats = { total: 0, sent: 0, opened: 0, started: 0, completed: 0, revoked: 0 };
    m.writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: m.writeText }, configurable: true });
  });

  it('opens on the link, lists the four sections and keeps the open one in the URL', () => {
    open();
    const nav = within(screen.getByRole('navigation', { name: ts.title }));
    expect(nav.getAllByRole('button').map((b) => b.textContent)).toEqual([ts.link.title, ts.embed.title, ts.prefill.title, ts.email.title]);
    expect(nav.getByRole('button', { name: ts.link.title }).getAttribute('aria-current')).toBe('page');

    fireEvent.click(nav.getByRole('button', { name: ts.embed.title }));
    const { search, replace } = m.navigate.mock.calls[0]![0] as { search: (prev: object) => object; replace: boolean };
    expect(replace).toBe(true);
    expect(search({ tab: 'x' })).toEqual({ tab: 'x', section: 'embed' });
  });

  it('shows and copies the public link, with its QR code', async () => {
    open();
    expect(screen.getByLabelText<HTMLInputElement>(ts.link.label).value).toBe(LINK);
    fireEvent.click(screen.getByRole('button', { name: ts.link.copy }));
    await waitFor(() => expect(m.writeText).toHaveBeenCalledWith(LINK));
    expect(screen.getByRole('img', { name: ts.qr.alt }).querySelector('svg')).toBeTruthy();
  });

  it('says who can open a form that is not for everyone', () => {
    m.form = makeForm({ respondentMode: 'members' });
    open();
    expect(screen.getByText(`Anyone with the link can open the form${ts.link.restrictionMembers}.`)).toBeTruthy();
  });

  it('switches everything off for a draft, and says so once', () => {
    m.form = makeForm({ status: 'draft', publicUrl: null });
    const view = open();
    expect(screen.getAllByText(ts.draftTitle)).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ts.link.copy }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ts.link.open }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ts.qr.downloadPng }).disabled).toBe(true);

    m.search = { section: 'embed' };
    view.rerender(<ShareTabPage />);
    expect(screen.getByText(ts.embed.previewUnavailable)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.embed.snippetCopy })).toBeNull();

    m.search = { section: 'email' };
    view.rerender(<ShareTabPage />);
    expect(screen.getByText(ts.email.emptyTitle)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.email.invite })).toBeNull();
  });

  it('says when a form is suspended or closed', () => {
    m.form = makeForm({ status: 'closed', moderation: { state: 'suspended', reason: 'Spam' } } as Partial<FormDetail>);
    open();
    expect(screen.getByText(ts.moderationSuspendedTitle)).toBeTruthy();
    expect(screen.getByText('Reason: Spam')).toBeTruthy();
    expect(screen.getByText(ts.closedTitle)).toBeTruthy();
  });

  it('changes the code and the preview with the picked display, and keeps them on another section', async () => {
    const user = userEvent.setup();
    const view = open('embed');
    const code = () => view.container.querySelector('pre')?.textContent ?? '';
    expect(code()).toContain('data-wf-mode="inline"');
    expect(screen.queryByLabelText(ts.embed.buttonText)).toBeNull();

    await user.click(screen.getByRole('radio', { name: ts.embed.modes.popover }));
    expect(code()).toContain('data-wf-mode="popover"');
    expect(screen.getByTitle(ts.embed.previewFrameTitle).getAttribute('src')).toContain('embed=popover');
    fireEvent.change(screen.getByLabelText(ts.embed.buttonText), { target: { value: 'Ask us' } });
    expect(code()).toContain('>Ask us</div>');

    m.search = { section: 'link' };
    view.rerender(<ShareTabPage />);
    m.search = { section: 'embed' };
    view.rerender(<ShareTabPage />);
    expect(code()).toContain('>Ask us</div>');
  });

  it('builds a prefilled link from the names and values', () => {
    open('prefill');
    expect(screen.getByLabelText<HTMLInputElement>(ts.prefill.result).value).toBe('');
    fireEvent.change(screen.getByLabelText(ts.prefill.name), { target: { value: 'campaign' } });
    fireEvent.change(screen.getByLabelText(ts.prefill.value), { target: { value: 'spring sale' } });
    expect(screen.getByLabelText<HTMLInputElement>(ts.prefill.result).value).toBe(`${LINK}?campaign=spring+sale`);
  });

  it('starts the invitations with one action, without a toolbar or counts', () => {
    open('email');
    expect(screen.getByText(ts.email.emptyTitle)).toBeTruthy();
    expect(screen.queryByPlaceholderText(ts.email.searchPlaceholder)).toBeNull();
    expect(screen.queryByText(ts.email.stats.total)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ts.email.invite }));
    expect(screen.getByRole('dialog', { name: 'invite' })).toBeTruthy();
  });

  it('reminds the ticked people, and only those who can be reminded', async () => {
    m.invitations = [invitation({}), invitation({ id: 'inv_2', email: 'bob@example.test', name: null }), invitation({ id: 'inv_3', email: 'cy@example.test', name: 'Cy', status: 'completed' })];
    m.stats = { total: 3, sent: 3, opened: 1, started: 1, completed: 1, revoked: 0 };
    m.remind.mockResolvedValue({ data: { reminded: 2, skipped: 0 } });
    open('email');

    expect(screen.getByRole('progressbar', { name: '1 of 3 completed' })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('checkbox', { name: 'Select cy@example.test' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select ann@example.test' }));
    fireEvent.click(screen.getByRole('checkbox', { name: ts.email.table.selectAll }));
    fireEvent.click(screen.getByRole('button', { name: 'Remind selected (2)' }));
    await waitFor(() => expect(m.remind).toHaveBeenCalledWith({ invitationIds: ['inv_1', 'inv_2'] }));
  });

  it('asks before revoking an invitation from its row menu', async () => {
    const user = userEvent.setup();
    m.invitations = [invitation({})];
    m.stats = { total: 1, sent: 1, opened: 0, started: 0, completed: 0, revoked: 0 };
    m.revoke.mockResolvedValue({});
    open('email');
    await user.click(screen.getByRole('button', { name: 'Open menu: ann@example.test' }));
    await user.click(screen.getByRole('menuitem', { name: ts.email.revoke }));
    expect(m.revoke).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: ts.email.revoke }));
    expect(m.revoke).toHaveBeenCalledWith('inv_1');
  });

  it('shows no invitations to someone who may not send them', () => {
    m.form = makeForm({}, false);
    open('email');
    expect(screen.getByText(ts.email.noPermission)).toBeTruthy();
    expect(m.useFormInvitations).not.toHaveBeenCalled();
  });
});
