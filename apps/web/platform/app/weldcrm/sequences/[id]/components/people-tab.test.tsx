import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

interface Page {
  data: Array<Record<string, unknown>>;
  pagination?: { totalCount: number; hasMore: boolean; cursor: string | null };
}

const state: { page: Page | undefined; isLoading: boolean } = { page: undefined, isLoading: false };
const useSequenceEnrollments = vi.fn(
  (_id: string, _filters: Record<string, unknown>, _options: { poll?: boolean }) => ({
    data: state.page,
    isLoading: state.isLoading,
  }),
);
const pauseMut = { mutateAsync: vi.fn(), isPending: false };
const resumeMut = { mutateAsync: vi.fn(), isPending: false };
const unenrollMut = { mutateAsync: vi.fn(), isPending: false };
const enrollMut = { mutateAsync: vi.fn(), isPending: false };
vi.mock('@/hooks/queries/use-sequences-queries', () => ({
  useSequenceEnrollments: (...args: [string, Record<string, unknown>, { poll?: boolean }]) =>
    useSequenceEnrollments(...args),
  usePauseEnrollment: () => pauseMut,
  useResumeEnrollment: () => resumeMut,
  useUnenrollCustomer: () => unenrollMut,
  useEnrollCustomers: () => enrollMut,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

// The key and its params, so the tests see which message and values were used.
vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));
const unit = (name: string) => ({ one: `{count} ${name}`, other: `{count} ${name}s` });
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: {
      weldconnect: {
        workflowEditorClient: {
          nodeSummary: {
            duration: { day: unit('day'), hour: unit('hour'), minute: unit('minute'), second: unit('second') },
          },
        },
      },
    },
  }),
}));

vi.mock('./enroll-customers-dialog', () => ({
  EnrollCustomersDialog: ({ open, onComplete }: { open: boolean; onComplete: () => void }) =>
    open ? <button onClick={onComplete}>enroll-dialog-complete</button> : null,
}));

import { PeopleTab } from './people-tab';

const NOW = new Date().toISOString();

function person(over: Record<string, unknown> = {}) {
  return {
    id: 'en_1',
    customerId: 'cust_1',
    customerFullName: 'Ann Lee',
    customerEmail: 'ann@example.com',
    status: 'active',
    currentStepIndex: 0,
    enrolledAt: NOW,
    errorMessage: null,
    ...over,
  };
}

function setPage(data: Array<Record<string, unknown>>, pagination?: Page['pagination']) {
  state.page = { data, pagination: pagination ?? { totalCount: data.length, hasMore: false, cursor: null } };
}

const lastFilters = () => useSequenceEnrollments.mock.calls.at(-1)![1];
const lastOptions = () => useSequenceEnrollments.mock.calls.at(-1)![2];

async function selectPerson(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: new RegExp(name) }));
}

async function openRowMenu(user: ReturnType<typeof userEvent.setup>) {
  const trigger = document.querySelector('button svg.lucide-ellipsis-vertical')!.closest('button')!;
  await user.click(trigger);
}

function renderTab(props: Partial<React.ComponentProps<typeof PeopleTab>> = {}) {
  const user = userEvent.setup();
  const view = render(<PeopleTab sequenceId="seq_1" sequenceStatus="active" {...props} />);
  return { user, ...view };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.page = undefined;
  state.isLoading = false;
  for (const m of [pauseMut, resumeMut, unenrollMut, enrollMut]) m.isPending = false;
});

describe('PeopleTab list', () => {
  it('shows the empty state while nobody is enrolled', () => {
    setPage([]);
    renderTab();
    expect(screen.getByText('crm.peopleTab.emptyTitle')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.noRecipientSelectedTitle')).toBeInTheDocument();
  });

  it('asks for the first page of 25 for the sequence', () => {
    setPage([]);
    renderTab({ sequenceId: 'seq_9' });
    expect(useSequenceEnrollments.mock.calls[0]![0]).toBe('seq_9');
    expect(lastFilters()).toEqual({ limit: 25, cursor: undefined, status: undefined, search: undefined });
  });

  it('names people by full name, company, first and last name, email, then "Unknown"', () => {
    setPage([
      person({ id: 'a', customerFullName: '', customerCompanyName: 'Acme BV' }),
      person({ id: 'b', customerFullName: '', customerFirstName: 'Bo', customerLastName: 'Chen' }),
      person({ id: 'c', customerFullName: '', customerEmail: 'c@example.com' }),
      person({ id: 'd', customerFullName: '', customerEmail: '' }),
    ]);
    renderTab();
    for (const name of ['Acme BV', 'Bo Chen', 'c@example.com', 'Unknown']) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
  });

  it('describes what each person is doing', () => {
    const steps = [{ type: 'delay', config: { hours: 1 } }, { type: 'send_email' }, { type: 'condition' }];
    setPage([
      person({ id: 'w', customerFullName: 'Waiting', currentStepIndex: 1 }),
      person({ id: 'm', customerFullName: 'Mailing', currentStepIndex: 1 }),
      person({ id: 'x', customerFullName: 'Done', status: 'completed' }),
      person({ id: 'p', customerFullName: 'Held', status: 'paused' }),
      person({ id: 'q', customerFullName: 'Queued', status: 'pending' }),
      person({ id: 'u', customerFullName: 'Left', status: 'unenrolled' }),
      person({ id: 'o', customerFullName: 'Other', status: 'weird' }),
    ]);
    renderTab({ steps });
    expect(screen.getAllByText('crm.peopleTab.statusDescWaitingFor:{"duration":"1 hour"}').length).toBeGreaterThan(0);
    expect(screen.getByText('crm.peopleTab.statusDescCompleted')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.statusDescPaused')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.statusDescPending')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.statusDescUnenrolled')).toBeInTheDocument();
    expect(screen.getByText('weird')).toBeInTheDocument();
  });

  it('describes an active person by the kind of step they are on', () => {
    const steps = [{ type: 'send_email' }, { type: 'condition' }, { type: 'tag', name: 'Tag them' }, { type: 'tag' }];
    setPage([
      person({ id: 'a', customerFullName: 'A', currentStepIndex: 0 }),
      person({ id: 'b', customerFullName: 'B', currentStepIndex: 1 }),
      person({ id: 'c', customerFullName: 'C', currentStepIndex: 2 }),
      person({ id: 'd', customerFullName: 'D', currentStepIndex: 3 }),
      person({ id: 'e', customerFullName: 'E', currentStepIndex: 4 }),
    ]);
    renderTab({ steps });
    expect(screen.getAllByText('crm.peopleTab.statusDescSendingEmail').length).toBeGreaterThan(0);
    expect(screen.getAllByText('crm.peopleTab.statusDescCheckingCondition').length).toBeGreaterThan(0);
    expect(screen.getByText('Tag them')).toBeInTheDocument();
    expect(screen.getAllByText('crm.peopleTab.statusDescRunning').length).toBeGreaterThan(0);
  });

  it('labels active and pending people "paused by the sequence" while the sequence is paused', () => {
    setPage([
      person({ id: 'a', customerFullName: 'Active Ann' }),
      person({ id: 'p', customerFullName: 'Pending Pat', status: 'pending' }),
      person({ id: 'c', customerFullName: 'Done Dan', status: 'completed' }),
    ]);
    renderTab({ sequenceStatus: 'paused' });
    expect(screen.getAllByText('crm.peopleTab.statusDescSequencePaused')).toHaveLength(2);
    expect(screen.getByText('crm.peopleTab.statusDescCompleted')).toBeInTheDocument();
    expect(screen.queryByText('crm.peopleTab.statusDescPending')).toBeNull();
  });

  it('explains failed runs in plain words and keeps the raw message in the tooltip', () => {
    setPage([
      person({ id: 'a', customerFullName: 'NoMail', status: 'failed', errorMessage: 'Step "x" failed: No recipients defined for send_email action' }),
      person({
        id: 'b',
        customerFullName: 'Blocked',
        status: 'failed',
        errorMessage: 'send_email refused: every recipient is suppressed (a@b.c)',
      }),
      person({ id: 'c', customerFullName: 'Blocked2', status: 'failed', errorMessage: 'every recipient is suppressed' }),
      person({ id: 'd', customerFullName: 'Gone', status: 'failed', errorMessage: 'Step type "y" is not available on this server' }),
      person({ id: 'e', customerFullName: 'Odd', status: 'failed', errorMessage: 'Something else broke' }),
      person({ id: 'f', customerFullName: 'Silent', status: 'failed', errorMessage: null }),
    ]);
    renderTab();
    expect(screen.getByText('crm.peopleTab.errorNoRecipient')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.errorSuppressedAddress:{"address":"a@b.c"}')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.errorSuppressed')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.errorStepUnavailable')).toBeInTheDocument();
    const odd = screen.getByText('Something else broke');
    expect(odd).toHaveAttribute('title', 'Something else broke');
    expect(screen.getByText('crm.peopleTab.statusFailed')).toBeInTheDocument();
  });

  it('describes a person held back by the sending limit, with a hint as the tooltip', () => {
    setPage([
      person({ id: 'a', customerFullName: 'Held', status: 'paused', stopReason: 'sending_limited' }),
      person({ id: 'b', customerFullName: 'Wait', status: 'active', stopReason: 'sending_limited' }),
      person({ id: 'c', customerFullName: 'Stopped', status: 'failed', errorMessage: 'sending_limited' }),
    ]);
    renderTab();
    const paused = screen.getByText('crm.peopleTab.statusDescSendingLimitedPaused');
    expect(paused).toHaveAttribute('title', 'crm.peopleTab.sendingLimitedHint');
    expect(screen.getByText('crm.peopleTab.statusDescSendingLimitedWaiting')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.statusDescSendingLimitedStopped')).toBeInTheDocument();
  });

  it('gives a plain row no tooltip', () => {
    setPage([person({ currentStepIndex: 0 })]);
    renderTab();
    expect(screen.getByText('crm.peopleTab.statusDescRunning')).not.toHaveAttribute('title');
  });
});

describe('PeopleTab paging', () => {
  const full = () => [person({ id: 'a', customerFullName: 'First' }), person({ id: 'b', customerFullName: 'Second' })];

  it('shows no pager when everything fits on one page', () => {
    setPage(full());
    renderTab();
    expect(screen.queryByLabelText('crm.peopleTab.pagePrevious')).toBeNull();
  });

  it('walks forward and back with the cursors the API returned', async () => {
    setPage(full(), { totalCount: 60, hasMore: true, cursor: 'cur_2' });
    const { user } = renderTab();
    expect(screen.getByText('crm.peopleTab.pageRange:{"from":1,"to":2,"total":60}')).toBeInTheDocument();
    expect(screen.getByLabelText('crm.peopleTab.pagePrevious')).toBeDisabled();

    await user.click(screen.getByLabelText('crm.peopleTab.pageNext'));
    expect(lastFilters().cursor).toBe('cur_2');
    expect(screen.getByText('crm.peopleTab.pageRange:{"from":26,"to":27,"total":60}')).toBeInTheDocument();

    await user.click(screen.getByLabelText('crm.peopleTab.pagePrevious'));
    expect(lastFilters().cursor).toBeUndefined();
    expect(screen.getByText('crm.peopleTab.pageRange:{"from":1,"to":2,"total":60}')).toBeInTheDocument();
  });

  it('disables Next on the last page and never shows a total below what is on screen', async () => {
    setPage(full(), { totalCount: 1, hasMore: true, cursor: 'cur_2' });
    const { user, rerender } = renderTab();
    expect(screen.getByText('crm.peopleTab.pageRange:{"from":1,"to":2,"total":2}')).toBeInTheDocument();
    await user.click(screen.getByLabelText('crm.peopleTab.pageNext'));

    setPage(full(), { totalCount: 52, hasMore: false, cursor: null });
    rerender(<PeopleTab sequenceId="seq_1" sequenceStatus="active" />);
    expect(screen.getByLabelText('crm.peopleTab.pageNext')).toBeDisabled();
    expect(screen.getByLabelText('crm.peopleTab.pagePrevious')).toBeEnabled();
  });

  it('a Next without a cursor stays disabled', () => {
    setPage(full(), { totalCount: 60, hasMore: true, cursor: null });
    renderTab();
    expect(screen.getByLabelText('crm.peopleTab.pageNext')).toBeDisabled();
  });
});

describe('PeopleTab search and filter', () => {
  it('searches after a pause in typing and starts again at the first page', async () => {
    setPage([person()], { totalCount: 60, hasMore: true, cursor: 'cur_2' });
    const { user, container } = renderTab();
    await user.click(screen.getByLabelText('crm.peopleTab.pageNext'));
    expect(lastFilters().cursor).toBe('cur_2');

    await user.click(container.querySelector('button svg.lucide-search')!.closest('button')!);
    await user.type(screen.getByPlaceholderText('crm.peopleTab.searchPlaceholder'), '  ann ');
    await waitFor(() => expect(lastFilters()).toMatchObject({ search: 'ann', cursor: undefined }));
  });

  it('keeps the search box open while it has text and closes it when emptied on blur', async () => {
    setPage([person()]);
    const { user, container } = renderTab();
    await user.click(container.querySelector('button svg.lucide-search')!.closest('button')!);
    const input = screen.getByPlaceholderText('crm.peopleTab.searchPlaceholder');
    expect(input).toHaveFocus();
    await user.type(input, 'a');
    await user.tab();
    expect(screen.getByPlaceholderText('crm.peopleTab.searchPlaceholder')).toBeInTheDocument();
    await user.clear(screen.getByPlaceholderText('crm.peopleTab.searchPlaceholder'));
    await user.tab();
    await waitFor(() => expect(screen.queryByPlaceholderText('crm.peopleTab.searchPlaceholder')).toBeNull());
  });

  it('filters by status and goes back to the first page', async () => {
    setPage([person()], { totalCount: 60, hasMore: true, cursor: 'cur_2' });
    const { user } = renderTab();
    await user.click(screen.getByLabelText('crm.peopleTab.pageNext'));
    expect(lastFilters().cursor).toBe('cur_2');

    await user.click(screen.getByRole('button', { name: /crm.peopleTab.filterButton/ }));
    await user.click(await screen.findByRole('button', { name: 'crm.peopleTab.statusPaused' }));
    await waitFor(() => expect(lastFilters()).toMatchObject({ status: 'paused', cursor: undefined }));
    expect(screen.getByRole('button', { name: /crm.peopleTab.filterButton/ })).toHaveTextContent('1');

    await user.click(screen.getByRole('button', { name: 'crm.peopleTab.statusPaused' }));
    await waitFor(() => expect(lastFilters().status).toBeUndefined());
  });
});

describe('PeopleTab polling', () => {
  it('polls only while the sequence is active', () => {
    setPage([]);
    const { rerender } = renderTab({ sequenceStatus: 'active' });
    expect(lastOptions()).toEqual({ poll: true });
    for (const status of ['paused', 'draft']) {
      rerender(<PeopleTab sequenceId="seq_1" sequenceStatus={status} />);
      expect(lastOptions()).toEqual({ poll: false });
    }
  });
});

describe('PeopleTab person menu', () => {
  it('shows Pause and Unenroll for an active person and pauses them', async () => {
    setPage([person({ id: 'en_7' })]);
    pauseMut.mutateAsync.mockResolvedValue({});
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    expect(screen.queryByText('crm.peopleTab.menuResume')).toBeNull();
    expect(screen.queryByText('crm.peopleTab.menuEnrollAgain')).toBeNull();
    expect(screen.getByText('crm.peopleTab.menuUnenroll')).toBeInTheDocument();
    await user.click(screen.getByText('crm.peopleTab.menuPause'));
    expect(pauseMut.mutateAsync).toHaveBeenCalledWith({ sequenceId: 'seq_1', enrollmentId: 'en_7' });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('crm.peopleTab.pausedSuccess'));
  });

  it('shows the server message when pausing a person fails', async () => {
    setPage([person()]);
    pauseMut.mutateAsync.mockRejectedValue(new Error('Sequence is not active'));
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuPause'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Sequence is not active'));
  });

  it('resumes a paused person while the sequence is active', async () => {
    setPage([person({ id: 'en_8', status: 'paused' })]);
    resumeMut.mutateAsync.mockResolvedValue({});
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuResume'));
    expect(resumeMut.mutateAsync).toHaveBeenCalledWith({ sequenceId: 'seq_1', enrollmentId: 'en_8' });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('crm.peopleTab.resumedSuccess'));
  });

  it('falls back to the generic message when resuming fails without text', async () => {
    setPage([person({ status: 'paused' })]);
    resumeMut.mutateAsync.mockRejectedValue('nope');
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuResume'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('crm.peopleTab.resumeFailed'));
  });

  it('hides Resume for a paused person while the sequence itself is paused', async () => {
    setPage([person({ status: 'paused' })]);
    const { user } = renderTab({ sequenceStatus: 'paused' });
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    expect(screen.queryByText('crm.peopleTab.menuResume')).toBeNull();
    expect(screen.getByText('crm.peopleTab.menuUnenroll')).toBeInTheDocument();
  });

  it('unenrolls through a confirm dialog that names the person', async () => {
    setPage([person({ id: 'en_9' })]);
    unenrollMut.mutateAsync.mockResolvedValue({});
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuUnenroll'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('crm.peopleTab.confirmUnenrollTitle:{"name":"Ann Lee"}')).toBeInTheDocument();
    expect(within(dialog).getByText('crm.peopleTab.confirmUnenrollDescription:{"name":"Ann Lee"}')).toBeInTheDocument();
    expect(unenrollMut.mutateAsync).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'crm.peopleTab.menuUnenroll' }));
    expect(unenrollMut.mutateAsync).toHaveBeenCalledWith({ sequenceId: 'seq_1', enrollmentId: 'en_9' });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('crm.peopleTab.unenrolledSuccess'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('does not unenroll when the dialog is cancelled', async () => {
    setPage([person()]);
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuUnenroll'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getAllByRole('button').find((b) => b.textContent !== 'crm.peopleTab.menuUnenroll' && !b.hasAttribute('data-slot-close') && /cancel/i.test(b.textContent ?? ''))!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(unenrollMut.mutateAsync).not.toHaveBeenCalled();
  });

  it('shows the server message when unenrolling fails and closes the dialog', async () => {
    setPage([person({ status: 'pending' })]);
    unenrollMut.mutateAsync.mockRejectedValue(new Error('Already gone'));
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuUnenroll'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'crm.peopleTab.menuUnenroll' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Already gone'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each(['failed', 'unenrolled', 'completed'])('offers "Enroll again" for a %s person, and nothing else', async (status) => {
    setPage([person({ status, customerId: 'cust_42' })]);
    enrollMut.mutateAsync.mockResolvedValue({ data: { enrolled: 1 } });
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    expect(screen.queryByText('crm.peopleTab.menuPause')).toBeNull();
    expect(screen.queryByText('crm.peopleTab.menuUnenroll')).toBeNull();
    await user.click(screen.getByText('crm.peopleTab.menuEnrollAgain'));
    expect(enrollMut.mutateAsync).toHaveBeenCalledWith({ sequenceId: 'seq_1', personIds: ['cust_42'] });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('crm.peopleTab.enrolledAgainSuccess:{"name":"Ann Lee"}'),
    );
  });

  it('says so when the person was already enrolled again', async () => {
    setPage([person({ status: 'failed' })]);
    enrollMut.mutateAsync.mockResolvedValue({ data: { enrolled: 0 } });
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuEnrollAgain'));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('crm.peopleTab.enrollAgainAlready:{"name":"Ann Lee"}'));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('treats a response without data as nobody enrolled', async () => {
    setPage([person({ status: 'failed' })]);
    enrollMut.mutateAsync.mockResolvedValue({});
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuEnrollAgain'));
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
  });

  it('shows the server message when enrolling again fails', async () => {
    setPage([person({ status: 'failed' })]);
    enrollMut.mutateAsync.mockRejectedValue(new Error('Person has no email'));
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    await openRowMenu(user);
    await user.click(screen.getByText('crm.peopleTab.menuEnrollAgain'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Person has no email'));
  });
});

describe('PeopleTab timeline', () => {
  it('shows what happened to the selected person, step by step', async () => {
    const steps = [{ type: 'send_email' }, { type: 'delay', config: { minutes: 90 } }, { type: 'condition' }, { type: 'tag', name: 'Tagged' }];
    setPage([
      person({
        status: 'completed',
        currentStepIndex: 4,
        completedAt: NOW,
        customerEmail: 'ann@example.com',
      }),
    ]);
    const { user } = renderTab({ steps });
    await selectPerson(user, 'Ann Lee');
    expect(screen.getByText('ann@example.com')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.timelineEnrolled')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.timelineAutomatedEmail')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.timelineWaited:{"duration":"1 hour 30 minutes"}')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.timelineConditionChecked')).toBeInTheDocument();
    expect(screen.getByText('Tagged')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.timelineCompletedSequence:{"name":"Ann Lee"}')).toBeInTheDocument();
  });

  it('shows a delay as still running while the person is active in it', async () => {
    setPage([person({ currentStepIndex: 1 })]);
    const { user } = renderTab({ steps: [{ type: 'delay', config: { hours: 2 } }] });
    await selectPerson(user, 'Ann Lee');
    expect(screen.getByText('crm.peopleTab.timelineWaiting:{"duration":"2 hours"}')).toBeInTheDocument();
  });

  it('falls back to a generic label for a delay of unknown length and an unnamed step', async () => {
    setPage([person({ status: 'completed', currentStepIndex: 2, completedAt: NOW })]);
    const { user } = renderTab({ steps: [{ type: 'delay', config: {} }, { type: 'tag' }] });
    await selectPerson(user, 'Ann Lee');
    expect(screen.getByText('crm.peopleTab.timelineDelay')).toBeInTheDocument();
    expect(screen.getByText('crm.peopleTab.timelineStepCompleted:{"step":2}')).toBeInTheDocument();
  });

  it.each([
    ['unenrolled', { unenrolledAt: NOW }, 'crm.peopleTab.timelineExitedSequence:{"name":"Ann Lee"}'],
    ['paused', { pausedAt: NOW }, 'crm.peopleTab.timelinePaused:{"name":"Ann Lee"}'],
    ['paused', { pausedAt: NOW, stopReason: 'sending_limited' }, 'crm.peopleTab.timelineSendingLimited:{"name":"Ann Lee"}'],
    ['failed', { failedAt: NOW, errorMessage: 'Boom' }, 'crm.peopleTab.timelineSequenceFailed:{"message":"Boom"}'],
    ['failed', { errorMessage: '' }, 'crm.peopleTab.timelineSequenceFailedNoMsg'],
    ['failed', { errorMessage: 'sending_limited' }, 'crm.peopleTab.timelineSendingLimited:{"name":"Ann Lee"}'],
  ])('ends the timeline of a %s person', async (status, extra, text) => {
    setPage([person({ status, ...extra })]);
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('adds the sending-limit hint above the timeline', async () => {
    setPage([person({ status: 'paused', pausedAt: NOW, stopReason: 'sending_limited' })]);
    const { user } = renderTab();
    await selectPerson(user, 'Ann Lee');
    expect(screen.getAllByText('crm.peopleTab.sendingLimitedHint').length).toBeGreaterThan(0);
  });

  it('writes enrolled times relative to now', async () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    setPage([
      person({ id: 'a', customerFullName: 'A', enrolledAt: ago(5 * 60_000) }),
      person({ id: 'b', customerFullName: 'B', enrolledAt: ago(60_000) }),
      person({ id: 'c', customerFullName: 'C', enrolledAt: ago(3 * 3_600_000) }),
      person({ id: 'd', customerFullName: 'D', enrolledAt: ago(3_600_000) }),
      person({ id: 'e', customerFullName: 'E', enrolledAt: ago(2 * 86_400_000) }),
      person({ id: 'f', customerFullName: 'F', enrolledAt: ago(86_400_000) }),
      person({ id: 'g', customerFullName: 'G', enrolledAt: '2020-01-02T00:00:00Z' }),
      person({ id: 'h', customerFullName: 'H', enrolledAt: null }),
    ]);
    renderTab();
    for (const key of [
      'relativeTimeMinutesPlural:{"count":5}',
      'relativeTimeMinutes:{"count":1}',
      'relativeTimeHoursPlural:{"count":3}',
      'relativeTimeHours:{"count":1}',
      'relativeTimeDaysPlural:{"count":2}',
      'relativeTimeDays:{"count":1}',
    ]) {
      expect(screen.getByText(`crm.peopleTab.${key}`)).toBeInTheDocument();
    }
    expect(screen.getByText(/2020/)).toBeInTheDocument();
  });

  it('writes a fresh enrollment as "just now"', () => {
    setPage([person()]);
    renderTab();
    expect(screen.getByText('crm.peopleTab.relativeTimeJustNow')).toBeInTheDocument();
  });
});

describe('PeopleTab enroll dialog', () => {
  it('opens from the Enroll button and closes when the enrollment completes', async () => {
    setPage([person()], { totalCount: 60, hasMore: true, cursor: 'cur_2' });
    const { user } = renderTab();
    await user.click(screen.getByLabelText('crm.peopleTab.pageNext'));
    expect(lastFilters().cursor).toBe('cur_2');
    expect(screen.queryByText('enroll-dialog-complete')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'crm.peopleTab.enrollButton' }));
    await user.click(screen.getByText('enroll-dialog-complete'));
    expect(screen.queryByText('enroll-dialog-complete')).toBeNull();
    expect(lastFilters().cursor).toBeUndefined();
  });
});
