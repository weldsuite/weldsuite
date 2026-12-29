import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';

const m = vi.hoisted(() => ({
  signals: [] as unknown[],
  state: { isPending: false, isError: false },
  hasNextPage: false,
  fetchNextPage: vi.fn(),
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
  search: '',
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: m.toastSuccess, error: m.toastError } }));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: m.push, replace: m.replace, back: m.back }),
  useSearchParams: () => new URLSearchParams(m.search),
  Link: ({ href, children, scroll: _scroll, replace: _replace, ...rest }: { href: string; children: React.ReactNode; scroll?: boolean; replace?: boolean }) => (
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
    const data = m.state.isError ? undefined : { pages: [{ data: m.signals, pagination: { totalCount: m.signals.length } }] };
    return { ...m.state, isSuccess: !m.state.isError, data, hasNextPage: m.hasNextPage, fetchNextPage: m.fetchNextPage, refetch: vi.fn() };
  },
  useHandleCrmSignal: () => ({ mutate: m.mutate, isPending: false }),
  isSignalTaken: (error: { status?: number }) => error.status === 409,
}));

import CrmInboxPage from './page';
import { makeRuleSignal, makeSignal } from './lib/signal.fixture';

const copy = en.crmInbox;

/** The page beside the list. */
const page = () => within(screen.getByTestId('crm-signal-page'));

const renderInbox = () => render(<CrmInboxPage />, { wrapper: ({ children }) => <I18nProvider initialLanguage="en">{children}</I18nProvider> });

/** Draws the Inbox with the first signal open. */
function renderOpened() {
  m.search = 'signal=csig_1';
  return renderInbox();
}

async function chooseMore(item: string) {
  await userEvent.click(page().getByRole('button', { name: copy.actions.more }));
  await userEvent.click(screen.getByRole('menuitem', { name: item }));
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
    m.search = '';
    m.hasNextPage = false;
    m.rules = [];
    m.canManage = false;
  });

  it('lists who and what happened, and opens a signal in the address', async () => {
    renderInbox();
    const row = screen.getByRole('link', { name: /Jo Smit/ });
    expect(row).toHaveTextContent(copy.kinds.invoice_overdue);
    expect(row).toHaveTextContent('Invoice 2026-041');
    expect(row).toHaveAttribute('href', '/weldcrm/inbox?signal=csig_1');
    expect(screen.getByText(copy.selectSignal)).toBeInTheDocument();
    expect(screen.getByText('Signals to follow up: 1')).toBeInTheDocument();
    await userEvent.click(row);
    expect(m.push).toHaveBeenCalledWith('/weldcrm/inbox?signal=csig_1');
  });

  it('shows what to do on the page of a signal, with links to both records', () => {
    renderOpened();
    expect(page().getByRole('heading', { name: copy.kinds.invoice_overdue })).toBeInTheDocument();
    expect(page().getByText(copy.next.invoice_overdue)).toBeInTheDocument();
    expect(page().getByText('jo@acme.test')).toBeInTheDocument();
    expect(page().getByRole('link', { name: 'Jo Smit' })).toHaveAttribute('href', '/weldcrm/people?stack=person:per_1:panel');
    expect(page().getByRole('link', { name: 'Acme' })).toHaveAttribute('href', '/weldcrm/companies?stack=company:com_1:panel');
  });

  it('goes from one signal to the next without filling the history, and closes to the list', async () => {
    m.signals = [makeSignal(), makeSignal({ id: 'csig_2', person: null })];
    renderOpened();
    await userEvent.click(screen.getByRole('link', { name: /^A.*Acme/ }));
    expect(m.replace).toHaveBeenLastCalledWith('/weldcrm/inbox?signal=csig_2');
    expect(m.push).not.toHaveBeenCalled();
    await userEvent.click(page().getByRole('button', { name: en.common.actions.close }));
    expect(m.replace).toHaveBeenLastCalledWith('/weldcrm/inbox');
  });

  it('opens a draft, and only marks the signal once the email is sent', async () => {
    renderOpened();
    await userEvent.click(page().getByRole('button', { name: copy.actions.email }));
    const draft = m.openCompose.mock.calls[0]![0] as { to: string; subject: string; onSent: () => void };
    expect(draft).toMatchObject({ to: 'jo@acme.test', subject: 'Reminder: invoice 2026-041' });
    expect(m.mutate).not.toHaveBeenCalled();
    act(() => draft.onSent());
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'act', action: 'email' }, expect.anything());
  });

  it('creates a task about the person and the company', async () => {
    renderOpened();
    await userEvent.click(page().getByRole('button', { name: copy.actions.task }));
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
    renderOpened();
    const call = page().getByRole('button', { name: copy.actions.call });
    await userEvent.click(call);
    expect(m.call).toHaveBeenCalledWith('+31201234567');
    expect(m.mutate).not.toHaveBeenCalled();
    await userEvent.click(call);
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'act', action: 'call' }, expect.anything());
  });

  it('suggests another step for someone who must not be called', () => {
    const signal = makeSignal({ kind: 'sign_stalled', suggestedAction: 'call' });
    m.signals = [{ ...signal, person: { ...signal.person!, doNotCall: true } }];
    renderOpened();
    expect(page().queryByRole('button', { name: copy.actions.call })).toBeNull();
    expect(page().getByRole('button', { name: copy.actions.email })).toBeInTheDocument();
    expect(page().getByText(copy.doNotCall)).toBeInTheDocument();
  });

  it('goes on to the next signal when one is done', async () => {
    m.signals = [makeSignal(), makeSignal({ id: 'csig_2' })];
    renderOpened();
    await userEvent.click(page().getByRole('button', { name: copy.actions.done }));
    expect(m.replace).toHaveBeenCalledWith('/weldcrm/inbox?signal=csig_2');
    const [input, callbacks] = m.mutate.mock.calls[0]! as [unknown, { onError: (e: unknown) => void }];
    expect(input).toEqual({ id: 'csig_1', step: 'act', action: 'open' });
    // Not saved: back to the one it was about.
    act(() => callbacks.onError({ status: 500 }));
    expect(m.toastError).toHaveBeenCalledWith(copy.toast.failed);
    expect(m.replace).toHaveBeenLastCalledWith('/weldcrm/inbox?signal=csig_1');
  });

  it('leaves the member where they went when a change is not saved after all', async () => {
    m.signals = [makeSignal(), makeSignal({ id: 'csig_2' }), makeSignal({ id: 'csig_3' })];
    const { rerender } = renderOpened();
    await userEvent.click(page().getByRole('button', { name: copy.actions.done }));
    const [, callbacks] = m.mutate.mock.calls[0]! as [unknown, { onError: (e: unknown) => void }];
    m.search = 'signal=csig_3';
    rerender(<CrmInboxPage />);
    m.replace.mockClear();
    act(() => callbacks.onError({ status: 500 }));
    expect(m.toastError).toHaveBeenCalledWith(copy.toast.failed);
    expect(m.replace).not.toHaveBeenCalled();
  });

  it('reads on for a signal further down the list, and says so when it is not there', () => {
    m.search = 'signal=csig_40';
    m.hasNextPage = true;
    const { rerender } = renderInbox();
    expect(m.fetchNextPage).toHaveBeenCalled();
    expect(screen.queryByText(copy.selectSignal)).toBeNull();
    m.hasNextPage = false;
    rerender(<CrmInboxPage />);
    expect(screen.getByText(copy.notFound.title)).toBeInTheDocument();
  });

  it('dismisses with an undo, and says when a colleague was first', async () => {
    renderOpened();
    await chooseMore(copy.actions.dismiss);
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

  it('offers the same from the menu of a row', async () => {
    renderInbox();
    fireEvent.contextMenu(screen.getByRole('link', { name: /Jo Smit/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.actions.dismiss }));
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'dismiss' }, expect.anything());
    expect(m.replace).not.toHaveBeenCalled();
  });

  it('stops usage signals about a person, not about a company', async () => {
    const usage = makeSignal({ kind: 'usage_up', facts: { change: 60 }, source: { type: 'panel_project', id: 'pnp_1', details: { title: 'Shop' } } });
    m.signals = [usage];
    const { unmount } = renderOpened();
    await chooseMore(copy.actions.mute);
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'mute' }, expect.anything());
    unmount();
    m.signals = [{ ...usage, person: null }];
    renderOpened();
    await userEvent.click(page().getByRole('button', { name: copy.actions.more }));
    expect(screen.queryByRole('menuitem', { name: copy.actions.mute })).toBeNull();
  });

  it('offers only the record to someone who may not change it', () => {
    m.signals = [makeSignal({ canAct: false })];
    renderOpened();
    expect(page().queryByRole('button', { name: copy.actions.email })).toBeNull();
    expect(page().getByRole('link', { name: copy.openSource.invoice_overdue })).toHaveAttribute('href', '/weldbooks/invoices/inv_1');
    expect(page().queryByRole('button', { name: copy.actions.more })).toBeNull();
    expect(page().getByRole('button', { name: copy.actions.done })).toBeDisabled();
  });

  it('shows who handled it in Done, and puts it back', async () => {
    m.signals = [makeSignal({ status: 'acted', action: 'email', handledBy: 'user_1', handledAt: '2026-12-27T10:00:00.000Z' })];
    m.search = 'view=done&signal=csig_1';
    renderInbox();
    expect(m.query).toHaveBeenLastCalledWith({ view: 'done', kind: undefined, owner: undefined });
    expect(page().getByText('Sam sent an email')).toBeInTheDocument();
    await userEvent.click(page().getByRole('button', { name: copy.actions.putBack }));
    expect(m.mutate).toHaveBeenCalledWith({ id: 'csig_1', step: 'reopen' }, expect.anything());
  });

  it('filters on own customers, and tells an empty Inbox from an empty filter', async () => {
    m.signals = [];
    renderInbox();
    expect(screen.getByText(copy.empty.open)).toBeInTheDocument();
    expect(screen.getByText(copy.empty.openHint)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.filter }));
    await userEvent.click(screen.getByRole('switch', { name: copy.mine }));
    expect(m.query).toHaveBeenLastCalledWith({ view: 'open', kind: undefined, owner: 'me' });
    expect(screen.getByText(copy.empty.filtered)).toBeInTheDocument();
  });

  it('shows what an own rule found, and opens its deal over the open signal', () => {
    m.signals = [makeRuleSignal()];
    renderOpened();
    expect(screen.getByRole('link', { name: /^J.*Quiet deals/ })).toHaveTextContent('New website');
    expect(page().getByRole('heading', { name: 'Quiet deals' })).toBeInTheDocument();
    expect(page().getByText(en.crmInboxRules.next.task)).toBeInTheDocument();
    expect(page().getByRole('link', { name: 'Open deal' })).toHaveAttribute('href', '/weldcrm/inbox?signal=csig_1&stack=opportunity:opp_1:panel');
  });

  it('filters on an own rule by its name, until that rule is gone', async () => {
    m.rules = [{ id: 'crul_1', name: 'Quiet deals' }];
    const { rerender } = renderInbox();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.filter }));
    await userEvent.click(screen.getByRole('combobox', { name: copy.kindFilter }));
    await userEvent.click(screen.getByRole('option', { name: 'Quiet deals' }));
    expect(m.query).toHaveBeenLastCalledWith({ view: 'open', kind: undefined, rule: 'crul_1', owner: undefined });
    m.rules = [];
    rerender(<CrmInboxPage />);
    expect(m.query).toHaveBeenLastCalledWith({ view: 'open', kind: undefined, rule: undefined, owner: undefined });
  });

  it('links to the rules only for who may change them', () => {
    const { rerender } = renderInbox();
    const link = () => screen.queryByRole('link', { name: en.crmInboxRules.manage });
    expect(link()).toBeNull();
    m.canManage = true;
    rerender(<CrmInboxPage />);
    expect(link()).toHaveAttribute('href', '/settings/apps/weldcrm?tab=inbox');
  });

  it('offers a retry when it cannot be loaded', () => {
    m.state = { isPending: false, isError: true };
    renderInbox();
    expect(screen.getByText(copy.loadFailed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.common.actions.retry })).toBeInTheDocument();
  });
});
