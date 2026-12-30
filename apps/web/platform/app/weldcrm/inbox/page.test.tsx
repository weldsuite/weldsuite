import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';

const m = vi.hoisted(() => ({
  signals: [] as unknown[],
  state: { isPending: false, isError: false },
  query: vi.fn(),
  mutate: vi.fn(),
  openCompose: vi.fn(),
  hasCompose: true,
  call: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  taskDialog: {} as Record<string, unknown>,
  rules: [] as unknown[],
  canManage: false,
}));

vi.mock('sonner', () => ({ toast: { success: m.toastSuccess, error: m.toastError } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/contexts/compose-context', () => ({
  useComposeSafe: () => (m.hasCompose ? { openCompose: m.openCompose } : null),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMembers: () => ({ data: { data: [{ userId: 'user_1', name: 'Sam', email: 'sam@us.test' }] } }),
}));
vi.mock('@/components/tasks/create-task-dialog', () => ({
  CreateTaskDialog: (props: Record<string, unknown>) => {
    m.taskDialog = props;
    return null;
  },
}));
vi.mock('./lib/use-signal-call', () => ({
  useSignalCall: () => ({ call: m.call, busy: false }),
  signalPhone: (signal: CrmSignal) => (signal.person?.doNotCall ? null : (signal.person?.phone ?? null)),
}));
vi.mock('@/components/object-panel', () => ({ useObjectPanelUrlSync: vi.fn() }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => m.canManage }) }));
vi.mock('@/hooks/queries/use-crm-signals-queries', () => ({
  useCrmSignalRules: () => ({ data: m.rules }),
  useCrmSignals: (query: unknown) => {
    m.query(query);
    return { ...m.state, data: { pages: [{ data: m.signals }] }, hasNextPage: false, refetch: vi.fn() };
  },
  useHandleCrmSignal: () => ({ mutate: m.mutate, isPending: false }),
  isSignalTaken: (error: { status?: number }) => error.status === 409,
}));

import CrmInboxPage from './page';
import { makeRuleSignal, makeSignal } from './lib/signal.fixture';

const copy = en.crmInbox;

async function openMenu() {
  await userEvent.click(screen.getByRole('button', { name: `${copy.actions.more}: Jo Smit` }));
}

// Radix selects need these, and jsdom has neither.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.scrollIntoView = () => undefined;

describe('the WeldCRM Inbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.signals = [makeSignal()];
    m.state = { isPending: false, isError: false };
    m.hasCompose = true;
    m.rules = [];
    m.canManage = false;
  });

  it('shows what an own rule found, and filters on that rule by its name', async () => {
    m.signals = [makeRuleSignal()];
    m.rules = [{ id: 'crul_1', name: 'Quiet deals' }];
    render(<CrmInboxPage />);
    const row = screen.getByRole('listitem', { name: 'Jo Smit' });
    expect(row).toHaveTextContent('Quiet deals');
    expect(row).toHaveTextContent(en.crmInboxRules.next.task);
    await userEvent.click(screen.getByRole('combobox', { name: copy.kindFilter }));
    await userEvent.click(screen.getByRole('option', { name: 'Quiet deals' }));
    expect(m.query).toHaveBeenLastCalledWith({ view: 'open', kind: undefined, rule: 'crul_1', owner: undefined });
  });

  it('links to the rules only for who may change them', () => {
    const { rerender } = render(<CrmInboxPage />);
    const link = () => screen.queryByRole('link', { name: en.crmInboxRules.manage });
    expect(link()).toBeNull();
    m.canManage = true;
    rerender(<CrmInboxPage />);
    expect(link()).toHaveAttribute('href', '/settings/apps/weldcrm?tab=inbox');
  });

  it('says who, what happened and what to do, with links to both records', () => {
    render(<CrmInboxPage />);
    const row = screen.getByRole('listitem', { name: 'Jo Smit' });
    expect(row).toHaveTextContent('Invoice 2026-041');
    expect(row).toHaveTextContent(copy.next.invoice_overdue);
    expect(within(row).getByRole('link', { name: 'Jo Smit' })).toHaveAttribute('href', '/weldcrm/people?stack=person:per_1:panel');
    expect(within(row).getByRole('link', { name: 'Acme' })).toHaveAttribute('href', '/weldcrm/companies?stack=company:com_1:panel');
  });

  it('opens a draft, and only marks the signal once the email is sent', async () => {
    render(<CrmInboxPage />);
    await userEvent.click(screen.getByRole('button', { name: copy.actions.email }));
    const draft = m.openCompose.mock.calls[0]![0] as { to: string; subject: string; onSent: () => void };
    expect(draft).toMatchObject({ to: 'jo@acme.test', subject: 'Reminder: invoice 2026-041' });
    expect(m.mutate).not.toHaveBeenCalled();
    act(() => draft.onSent());
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'act', action: 'email' }, expect.anything());
  });

  it('creates a task about the person and the company', async () => {
    render(<CrmInboxPage />);
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: copy.actions.task }));
    expect(m.taskDialog).toMatchObject({
      open: true,
      defaultTitle: 'Follow up on invoice 2026-041: Jo Smit',
      record: { companyId: 'com_1', personId: 'per_1' },
    });
    expect(m.mutate).not.toHaveBeenCalled();
    act(() => (m.taskDialog.onTaskCreated as () => void)());
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'act', action: 'task' }, expect.anything());
  });

  it('marks a call only when it was placed', async () => {
    m.signals = [makeSignal({ kind: 'sign_stalled', suggestedAction: 'call', facts: { outcome: 'expired' } })];
    m.call.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<CrmInboxPage />);
    const call = screen.getByRole('button', { name: copy.actions.call });
    await userEvent.click(call);
    expect(m.call).toHaveBeenCalledWith('+31201234567');
    expect(m.mutate).not.toHaveBeenCalled();
    await userEvent.click(call);
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'act', action: 'call' }, expect.anything());
  });

  it('suggests another step for someone who must not be called', () => {
    const signal = makeSignal({ kind: 'sign_stalled', suggestedAction: 'call' });
    m.signals = [{ ...signal, person: { ...signal.person!, doNotCall: true } }];
    render(<CrmInboxPage />);
    expect(screen.queryByRole('button', { name: copy.actions.call })).toBeNull();
    expect(screen.getByRole('button', { name: copy.actions.email })).toBeInTheDocument();
    expect(screen.getByText(copy.doNotCall)).toBeInTheDocument();
  });

  it('dismisses with an undo, and says when a colleague was first', async () => {
    render(<CrmInboxPage />);
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: copy.actions.dismiss }));
    const [input, callbacks] = m.mutate.mock.calls[0]! as [unknown, { onSuccess: () => void; onError: (e: unknown) => void }];
    expect(input).toEqual({ id: 'csig_1', step: 'dismiss' });
    act(() => callbacks.onSuccess());
    const options = m.toastSuccess.mock.calls[0]![1] as { action: { label: string; onClick: () => void } };
    expect(options.action.label).toBe(copy.actions.undo);
    act(() => options.action.onClick());
    expect(m.mutate).toHaveBeenLastCalledWith({ id: 'csig_1', step: 'reopen' }, expect.anything());
    act(() => callbacks.onError({ status: 409 }));
    expect(m.toastError).toHaveBeenCalledWith(copy.toast.taken);
  });

  it('stops usage signals about a person, not about a company', async () => {
    const usage = makeSignal({ kind: 'usage_up', facts: { change: 60 }, source: { type: 'panel_project', id: 'pnp_1', details: { title: 'Shop' } } });
    m.signals = [usage];
    const { unmount } = render(<CrmInboxPage />);
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: copy.actions.mute }));
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'mute' }, expect.anything());
    unmount();
    m.signals = [{ ...usage, person: null }];
    render(<CrmInboxPage />);
    await userEvent.click(screen.getByRole('button', { name: `${copy.actions.more}: Acme` }));
    expect(screen.queryByRole('menuitem', { name: copy.actions.mute })).toBeNull();
  });

  it('offers only the record to someone who may not change it', () => {
    m.signals = [makeSignal({ canAct: false })];
    render(<CrmInboxPage />);
    expect(screen.queryByRole('button', { name: copy.actions.email })).toBeNull();
    expect(screen.getByRole('link', { name: copy.openSource.invoice_overdue })).toHaveAttribute('href', '/weldbooks/invoices/inv_1');
    expect(screen.queryByRole('button', { name: `${copy.actions.more}: Jo Smit` })).toBeNull();
  });

  it('shows who handled it in Done, and puts it back', async () => {
    m.signals = [makeSignal({ status: 'acted', action: 'email', handledBy: 'user_1', handledAt: '2026-12-27T10:00:00.000Z' })];
    render(<CrmInboxPage />);
    await userEvent.click(screen.getByRole('tab', { name: copy.views.done }));
    expect(m.query).toHaveBeenLastCalledWith({ view: 'done', kind: undefined, owner: undefined });
    expect(screen.getByText(/Sam sent an email/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: copy.actions.putBack }));
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'reopen' }, expect.anything());
  });

  it('filters on own customers, and tells an empty Inbox from an empty filter', async () => {
    m.signals = [];
    render(<CrmInboxPage />);
    expect(screen.getByText(copy.empty.open)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: copy.mine }));
    expect(m.query).toHaveBeenLastCalledWith({ view: 'open', kind: undefined, owner: 'me' });
    expect(screen.getByText(copy.empty.filtered)).toBeInTheDocument();
  });

  it('offers a retry when it cannot be loaded', () => {
    m.state = { isPending: false, isError: true };
    render(<CrmInboxPage />);
    expect(screen.getByText(copy.loadFailed)).toBeInTheDocument();
  });
});
