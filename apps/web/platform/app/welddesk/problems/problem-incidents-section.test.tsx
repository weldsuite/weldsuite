/**
 * A problem's linked tickets in the reading pane: the list with each ticket's
 * link into the inbox, loading, error and empty states, the closed notice,
 * unlinking, and linking a ticket through the picker with its refusal shown.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ApiError } from '@weldsuite/api-client';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';
import type { DeskLinkSummary } from '@/hooks/queries/use-desk-link-queries';
import type { DeskProblem } from '@/hooks/queries/use-desk-problem-queries';

interface SetProblemInput {
  id: string;
  problemId: string | null;
}
interface MutateOptions {
  onSuccess?: () => void;
  onError?: (err: unknown) => void;
}
interface IncidentsQuery {
  data: DeskLinkSummary[] | undefined;
  isLoading: boolean;
  isError: boolean;
}

const state = vi.hoisted(() => ({
  query: { data: undefined, isLoading: false, isError: false } as IncidentsQuery,
  queriedId: vi.fn<(id: string) => void>(),
  refetch: vi.fn<() => Promise<unknown>>(),
  pending: false,
  setProblem: vi.fn<(input: SetProblemInput, options: MutateOptions) => void>(),
  toastSuccess: vi.fn<(message: string) => void>(),
  toastError: vi.fn<(message: string) => void>(),
}));

vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof en) => en[ns] };
});
vi.mock('sonner', () => ({ toast: { success: (m: string) => state.toastSuccess(m), error: (m: string) => state.toastError(m) } }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, title, children }: { href: string; title?: string; children: ReactNode }) => (
    <a href={href} title={title}>
      {children}
    </a>
  ),
}));
// The refusal helpers stay real; only the API client they sit beside is left out.
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/hooks/queries/use-desk-problem-queries', () => ({
  useDeskProblemIncidents: (id: string) => {
    state.queriedId(id);
    return { ...state.query, refetch: state.refetch };
  },
  useSetDeskConversationProblem: () => ({ mutate: state.setProblem, isPending: state.pending }),
}));
// The picker has its own search query: here it shows what it was given and picks on a click.
vi.mock('../inbox/ticket-picker-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../inbox/ticket-picker-dialog')>()),
  TicketPickerDialog: ({
    open,
    onOpenChange,
    title,
    description,
    exclude,
    disabled,
    notice,
    onPick,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    description?: string;
    exclude: string[];
    disabled?: boolean;
    notice?: ReactNode;
    onPick: (conversation: DeskConversation) => void;
  }) => (
    <div data-testid="picker" data-open={String(open)} data-exclude={exclude.join(',')} data-disabled={String(disabled)}>
      <p>{title}</p>
      <p>{description}</p>
      <div data-testid="picker-notice">{notice}</div>
      <button type="button" onClick={() => onPick({ id: 'dconv_9', conversationNumber: 19 } as unknown as DeskConversation)}>
        Pick ticket
      </button>
      <button type="button" onClick={() => onOpenChange(true)}>
        Open picker
      </button>
      <button type="button" onClick={() => onOpenChange(false)}>
        Close picker
      </button>
    </div>
  ),
}));

import { ProblemIncidentsSection } from './problem-incidents-section';

function problem(overrides: Partial<DeskProblem> = {}): DeskProblem {
  return {
    id: 'dprob_1',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-02T10:00:00.000Z',
    problemNumber: 7,
    title: 'Checkout fails',
    description: 'The pay button does nothing',
    status: 'investigating',
    priority: 'high',
    rootCause: null,
    workaround: null,
    resolution: null,
    assigneeId: 'user_ada',
    departmentId: 'dept_pay',
    articleId: null,
    knownErrorAt: null,
    resolvedAt: null,
    closedAt: null,
    createdById: 'user_noah',
    incidentCount: 3,
    openIncidentCount: 2,
    ...overrides,
  };
}

function ticket(overrides: Partial<DeskLinkSummary> = {}): DeskLinkSummary {
  return {
    id: 'dconv_1',
    conversationNumber: 12,
    title: 'Charged twice',
    state: 'open',
    channel: 'email',
    name: 'Pieter Visser',
    email: 'pieter@example.com',
    assigneeId: null,
    isMajorIncident: false,
    ...overrides,
  };
}

const TICKETS: DeskLinkSummary[] = [
  ticket(),
  ticket({ id: 'dconv_2', conversationNumber: 13, title: 'Pay button dead', channel: 'phone', name: null, email: 'anna@example.com' }),
  ticket({ id: 'dconv_3', conversationNumber: 14, title: null, state: 'closed', name: null, email: null }),
];

interface SectionOptions {
  problem?: DeskProblem;
  canUpdate?: boolean;
  picking?: boolean;
}

function renderSection({ problem: shown = problem(), canUpdate = true, picking = false }: SectionOptions = {}) {
  const onPickingChange = vi.fn<(open: boolean) => void>();
  const view = render(
    <ProblemIncidentsSection problem={shown} canUpdate={canUpdate} picking={picking} onPickingChange={onPickingChange} />,
  );
  return { onPickingChange, ...view };
}

const refusal = (reason: string, message?: string) =>
  new ApiError(message ?? 'Conflict', 409, { error: { code: 'CONFLICT', message, details: { reason } } });
const lastCall = () => {
  const call = state.setProblem.mock.calls.at(-1);
  if (!call) throw new Error('no ticket was linked or unlinked');
  return call;
};
const rows = () => screen.getAllByTestId('desk-problem-incident');
const picker = () => screen.getByTestId('picker');

beforeEach(() => {
  state.query = { data: TICKETS, isLoading: false, isError: false };
  state.pending = false;
  for (const mock of [state.queriedId, state.refetch, state.setProblem, state.toastSuccess, state.toastError]) mock.mockReset();
  state.refetch.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('ProblemIncidentsSection', () => {
  it('lists the linked tickets under the open and total count, each opening in the inbox', () => {
    renderSection();

    expect(state.queriedId).toHaveBeenCalledWith('dprob_1');
    expect(screen.getByRole('heading', { name: 'Linked tickets · 2 of 3 open' })).toBeInTheDocument();
    expect(rows()).toHaveLength(3);

    const [email, phone, closed] = rows().map((row) => within(row).getByRole('link'));
    expect(email).toHaveAttribute('href', '/welddesk/inbox/dconv_1');
    expect(email).toHaveAttribute('title', 'Open ticket #12');
    expect(email).toHaveTextContent('#12 Charged twice');
    expect(email).toHaveTextContent('Open · Pieter Visser');

    expect(phone).toHaveAttribute('href', '/welddesk/inbox/phone/dconv_2');
    expect(phone).toHaveTextContent('Open · anna@example.com');

    expect(closed).toHaveAttribute('href', '/welddesk/inbox/dconv_3');
    expect(closed).toHaveTextContent('#14 Untitled ticket');
    expect(closed).toHaveTextContent('Closed · Unknown customer');

    expect(screen.queryByText('This problem is closed and takes no new tickets. Reopen it to link more.')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows a skeleton while the tickets load', () => {
    state.query = { data: undefined, isLoading: true, isError: false };
    renderSection();

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByTestId('desk-problem-incidents')).toBeNull();
    expect(screen.queryByText('No tickets are linked to this problem yet.')).toBeNull();
    expect(picker()).toHaveAttribute('data-exclude', '');
  });

  it('shows the error with a retry that loads the tickets again', () => {
    state.query = { data: undefined, isLoading: false, isError: true };
    renderSection();

    expect(screen.getByRole('alert')).toHaveTextContent('The problem could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('says so when no ticket is linked yet', () => {
    state.query = { data: [], isLoading: false, isError: false };
    renderSection({ problem: problem({ incidentCount: 0, openIncidentCount: 0 }) });

    expect(screen.getByRole('heading', { name: 'Linked tickets · 0 of 0 open' })).toBeInTheDocument();
    expect(screen.getByText('No tickets are linked to this problem yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('desk-problem-incidents')).toBeNull();
  });

  it('tells that a closed problem takes no new tickets', () => {
    renderSection({ problem: problem({ status: 'closed', closedAt: '2026-01-05T10:00:00.000Z' }) });
    expect(screen.getByText('This problem is closed and takes no new tickets. Reopen it to link more.')).toBeInTheDocument();
  });

  it('offers no unlinking without the permission to change tickets', () => {
    renderSection({ canUpdate: false });
    expect(rows()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /Unlink ticket/ })).toBeNull();
  });

  it('unlinks a ticket and says so', () => {
    renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Unlink ticket #13' }));

    const [input, options] = lastCall();
    expect(input).toEqual({ id: 'dconv_2', problemId: null });
    options.onSuccess?.();
    expect(state.toastSuccess).toHaveBeenCalledWith('Ticket unlinked');
  });

  it.each([
    ['the refusal in words when the server gives a reason it knows', refusal('merged'), 'This ticket was merged into another one. Link the ticket it was merged into instead.'],
    ["the server's message for a reason it has no words for", refusal('locked', 'The ticket is locked.'), 'The ticket is locked.'],
    ['a general message otherwise', new Error('Failed to fetch'), 'The ticket could not be linked.'],
  ])('shows %s when unlinking fails', (_case, err, message) => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Unlink ticket #12' }));

    lastCall()[1].onError?.(err);

    expect(state.toastError).toHaveBeenCalledWith(message);
    expect(state.toastSuccess).not.toHaveBeenCalled();
  });

  it('disables unlinking and the picker while a change is on its way', () => {
    state.pending = true;
    renderSection();

    for (const button of screen.getAllByRole('button', { name: /Unlink ticket/ })) expect(button).toBeDisabled();
    expect(picker()).toHaveAttribute('data-disabled', 'true');
  });
});

describe('linking a ticket', () => {
  it('opens the picker as asked, leaving out the tickets already linked', () => {
    const { rerender, onPickingChange } = renderSection();
    expect(picker()).toHaveAttribute('data-open', 'false');
    expect(picker()).toHaveAttribute('data-disabled', 'false');

    rerender(<ProblemIncidentsSection problem={problem()} canUpdate picking onPickingChange={onPickingChange} />);

    expect(picker()).toHaveAttribute('data-open', 'true');
    expect(picker()).toHaveAttribute('data-exclude', 'dconv_1,dconv_2,dconv_3');
    expect(within(picker()).getByText('Link a ticket to this problem')).toBeInTheDocument();
    expect(within(picker()).getByText('Pick the ticket that is caused by this problem.')).toBeInTheDocument();
  });

  it('links the picked ticket to the problem, then closes the picker and says so', () => {
    const { onPickingChange } = renderSection({ picking: true });

    fireEvent.click(screen.getByRole('button', { name: 'Pick ticket' }));

    const [input, options] = lastCall();
    expect(input).toEqual({ id: 'dconv_9', problemId: 'dprob_1' });
    expect(onPickingChange).not.toHaveBeenCalled();

    act(() => options.onSuccess?.());
    expect(onPickingChange).toHaveBeenCalledWith(false);
    expect(state.toastSuccess).toHaveBeenCalledWith('Ticket linked');
  });

  it('shows a refusal in the picker, and clears it once a pick goes through', () => {
    const { onPickingChange } = renderSection({ picking: true });

    fireEvent.click(screen.getByRole('button', { name: 'Pick ticket' }));
    act(() => lastCall()[1].onError?.(refusal('problem_closed')));

    expect(screen.getByTestId('picker-notice')).toHaveTextContent('This problem is closed and takes no new tickets.');
    expect(onPickingChange).not.toHaveBeenCalled();
    expect(state.toastError).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Pick ticket' }));
    act(() => lastCall()[1].onSuccess?.());

    expect(screen.getByTestId('picker-notice')).toBeEmptyDOMElement();
  });

  it("shows the server's message, or a general one, when the link fails for another reason", () => {
    renderSection({ picking: true });

    fireEvent.click(screen.getByRole('button', { name: 'Pick ticket' }));
    act(() => lastCall()[1].onError?.(new ApiError('Bad gateway', 502, { error: { code: 'BAD_GATEWAY', message: 'Try again in a minute.' } })));
    expect(screen.getByTestId('picker-notice')).toHaveTextContent('Try again in a minute.');

    fireEvent.click(screen.getByRole('button', { name: 'Pick ticket' }));
    act(() => lastCall()[1].onError?.(new Error('Failed to fetch')));
    expect(screen.getByTestId('picker-notice')).toHaveTextContent('The ticket could not be linked.');
  });

  it('keeps the refusal while the picker stays open, and forgets it when the picker closes', () => {
    const { onPickingChange } = renderSection({ picking: true });
    fireEvent.click(screen.getByRole('button', { name: 'Pick ticket' }));
    act(() => lastCall()[1].onError?.(refusal('merged')));

    fireEvent.click(screen.getByRole('button', { name: 'Open picker' }));
    expect(onPickingChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId('picker-notice')).toHaveTextContent('This ticket was merged into another one.');

    fireEvent.click(screen.getByRole('button', { name: 'Close picker' }));
    expect(onPickingChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('picker-notice')).toBeEmptyDOMElement();
  });
});
