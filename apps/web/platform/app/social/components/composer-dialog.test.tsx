import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  update: vi.fn(),
  createApproval: vi.fn(),
  createPost: vi.fn(),
  publish: vi.fn(),
  createAccount: vi.fn(),
  approvalRequired: true,
  accounts: [] as { id: string; platform: string; name: string; username?: string; metadata?: object }[],
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale, format: (text: string) => text }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/use-file-upload', () => ({ useFileUpload: () => ({ uploadFile: vi.fn(), isUploading: false }) }));
vi.mock('@/hooks/queries/use-social-queries', () => {
  const mutation = (mutateAsync: unknown = vi.fn()) => ({ mutateAsync, isPending: false });
  return {
    useSocialAccounts: () => ({ data: { data: m.accounts } }),
    useCreateSocialAccount: () => mutation(m.createAccount),
    useSocialMedia: () => ({ data: { data: [] } }),
    useSocialTimezones: () => ({ data: { data: ['UTC'] } }),
    useSocialSettings: () => ({ data: { data: { defaultTimezone: 'UTC', defaultApprovalRequired: m.approvalRequired } } }),
    useCreateSocialPost: () => mutation(m.createPost),
    usePublishSocialPost: () => mutation(m.publish),
    useUpdateSocialPost: () => mutation(m.update),
    useCreateSocialMedia: () => mutation(),
    useCreateSocialApproval: () => mutation(m.createApproval),
  };
});

import { ComposerDialog } from './composer-dialog';

const ts = en.social;
const ACCOUNTS = [
  { id: 'a', platform: 'linkedin', name: 'Acme' },
  { id: 'b', platform: 'instagram', name: 'Acme Shop' },
];
const ALL_IDS = ['a', 'b'];
beforeEach(() => {
  m.accounts = ACCOUNTS;
});
const post = {
  id: 'spo_1',
  content: 'Hello',
  targetAccountIds: ['b', 'a'],
  mediaIds: null,
  scheduledAt: '2027-01-04T09:00:00.000Z',
  timezone: 'UTC',
  status: 'scheduled',
  approvedAt: '2026-12-20T10:00:00.000Z',
};
const open = (editPost: typeof post | (Omit<typeof post, 'approvedAt'> & { approvedAt: null })) =>
  render(<ComposerDialog open onOpenChange={vi.fn()} editPost={editPost} />);
const submit = () => screen.queryByRole('button', { name: ts.posts.submitForApproval });
const schedule = () => screen.queryByRole('button', { name: ts.actions.schedule });

describe('ComposerDialog with "Require approval" on', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.approvalRequired = true;
    m.update.mockResolvedValue({});
    m.createApproval.mockResolvedValue({});
  });

  it('plans an approved post at another time without a new approval', async () => {
    open(post);
    expect(submit()).toBeNull();
    await userEvent.click(schedule()!);
    await waitFor(() => expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'spo_1', status: 'scheduled' })));
    expect(m.createApproval).not.toHaveBeenCalled();
  });

  it('asks for approval once the text or the accounts change', async () => {
    open(post);
    await userEvent.type(screen.getByPlaceholderText(ts.compose.whatToShare), '!');
    expect(schedule()).toBeNull();
    await userEvent.click(submit()!);
    await waitFor(() => expect(m.createApproval).toHaveBeenCalledWith(expect.objectContaining({ postId: 'spo_1' })));

    await userEvent.type(screen.getByPlaceholderText(ts.compose.whatToShare), '{Backspace}');
    expect(schedule()).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: /Acme Shop/ }));
    expect(submit()).toBeTruthy();
  });

  it('asks for approval of a post nobody approved', () => {
    open({ ...post, approvedAt: null });
    expect(submit()).toBeTruthy();
    expect(schedule()).toBeNull();
  });
});

describe('ComposerDialog without accounts', () => {
  it('adds one right there and picks it for the post', async () => {
    m.approvalRequired = false;
    m.accounts = [];
    m.createAccount.mockImplementation(async () => {
      m.accounts = [{ id: 'new', platform: 'facebook', name: 'Shop' }];
      return { data: { id: 'new' } };
    });
    render(<ComposerDialog open onOpenChange={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: ts.accounts.addAccount }));
    await userEvent.type(screen.getByLabelText(ts.accounts.name), 'Shop');
    await userEvent.click(screen.getByRole('button', { name: ts.accounts.addAccount }));
    expect(m.createAccount).toHaveBeenCalledWith({ platform: 'facebook', name: 'Shop' });
    expect(await screen.findByRole('checkbox', { name: /Shop/ })).toBeChecked();
  });
});

describe('ComposerDialog with a connected account', () => {
  const publishNow = () => screen.queryByRole('button', { name: ts.publishing.publishNow });

  beforeEach(() => {
    vi.clearAllMocks();
    m.approvalRequired = false;
    m.accounts = [{ ...ACCOUNTS[0], metadata: { connectedAt: '2026-12-01T10:00:00.000Z' } }, ACCOUNTS[1]];
    m.createPost.mockResolvedValue({ data: { id: 'spo_9' } });
    m.publish.mockResolvedValue({});
  });

  it('publishes a post now', async () => {
    render(<ComposerDialog open onOpenChange={vi.fn()} />);
    await userEvent.type(screen.getByPlaceholderText(ts.compose.whatToShare), 'Hi');
    // An account added by hand is only planned for.
    await userEvent.click(screen.getByRole('checkbox', { name: /Acme Shop/ }));
    expect(publishNow()).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: /LinkedIn/ }));
    await userEvent.click(publishNow()!);
    await waitFor(() => expect(m.publish).toHaveBeenCalledWith('spo_9'));
  });

  it('leaves that to an approver when posts need approval', async () => {
    m.approvalRequired = true;
    render(<ComposerDialog open onOpenChange={vi.fn()} defaultAccountIds={ALL_IDS} />);
    expect(publishNow()).toBeNull();
  });
});
