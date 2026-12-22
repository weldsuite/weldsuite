/**
 * The box that shares a problem's workaround with its open linked tickets: the
 * text as typed, the note or reply mode, how many tickets get it, Ctrl+Enter,
 * and the server's answer or refusal as a toast.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import type { DeskProblem, DeskProblemShareVisibility } from '@/hooks/queries/use-desk-problem-queries';

interface ShareInput {
  id: string;
  body: string;
  visibility: DeskProblemShareVisibility;
}
interface Shared {
  data: { visibility: DeskProblemShareVisibility; delivered: number; skipped: number; conversationIds: string[] };
}
interface ShareOptions {
  onSuccess?: (res: Shared) => void;
  onError?: (err: unknown) => void;
}

const state = vi.hoisted(() => ({
  pending: false,
  share: vi.fn<(input: ShareInput, options: ShareOptions) => void>(),
  toastSuccess: vi.fn<(message: string) => void>(),
  toastWarning: vi.fn<(message: string) => void>(),
  toastError: vi.fn<(message: string) => void>(),
}));

vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof en) => en[ns] };
});
vi.mock('sonner', () => ({
  toast: {
    success: (m: string) => state.toastSuccess(m),
    warning: (m: string) => state.toastWarning(m),
    error: (m: string) => state.toastError(m),
  },
}));
// The refusal helpers stay real; only the API client they sit beside is left out.
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/hooks/queries/use-desk-problem-queries', () => ({
  useShareDeskProblemWorkaround: () => ({ mutate: state.share, isPending: state.pending }),
}));
vi.mock('@/components/member-avatar', () => ({
  MemberAvatar: ({ userId, name }: { userId?: string; name?: string }) => (
    <span data-testid="avatar" data-user-id={userId ?? 'none'}>
      {name}
    </span>
  ),
}));

import { ShareWorkaroundBox } from './share-workaround-box';

function problem(overrides: Partial<DeskProblem> = {}): DeskProblem {
  return {
    id: 'dprob_1',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-02T10:00:00.000Z',
    problemNumber: 7,
    title: 'Checkout fails',
    description: 'The pay button does nothing',
    status: 'known_error',
    priority: 'high',
    rootCause: null,
    workaround: 'Pay with PayPal until the fix is in.',
    resolution: null,
    assigneeId: 'user_ada',
    departmentId: 'dept_pay',
    articleId: null,
    knownErrorAt: '2026-01-02T09:00:00.000Z',
    resolvedAt: null,
    closedAt: null,
    createdById: 'user_noah',
    incidentCount: 4,
    openIncidentCount: 3,
    ...overrides,
  };
}

interface BoxOptions {
  openIncidentCount?: number;
  initialText?: string;
  meId?: string | null;
}

function renderBox({ openIncidentCount = 3, initialText = 'Pay with PayPal until the fix is in.', meId = 'user_ada' }: BoxOptions = {}) {
  const onClose = vi.fn<() => void>();
  render(
    <ShareWorkaroundBox
      problem={problem({ openIncidentCount })}
      initialText={initialText}
      me={{ id: meId, name: 'Ada Lovelace' }}
      onClose={onClose}
    />,
  );
  return { onClose };
}

const shared = (visibility: DeskProblemShareVisibility, delivered: number, skipped: number): Shared => ({
  data: { visibility, delivered, skipped, conversationIds: [] },
});
const refusal = (reason: string | null, message?: string) =>
  new ApiError(message ?? 'Conflict', 409, { error: { code: 'CONFLICT', message, details: reason ? { reason } : {} } });

const textbox = () => screen.getByRole('textbox', { name: 'Text' });
const sendButton = () => screen.getByTestId('desk-problem-share-send');
const lastCall = () => {
  const call = state.share.mock.calls.at(-1);
  if (!call) throw new Error('nothing was shared');
  return call;
};

beforeEach(() => {
  state.pending = false;
  for (const mock of [state.share, state.toastSuccess, state.toastWarning, state.toastError]) mock.mockReset();
});
afterEach(cleanup);

describe('ShareWorkaroundBox', () => {
  it('starts as an internal note from the agent, with the workaround as typed and the open tickets it goes to', () => {
    renderBox();

    expect(screen.getByRole('form', { name: 'Share the workaround' })).toBeInTheDocument();
    expect(screen.getByTestId('avatar')).toHaveTextContent('Ada Lovelace');
    expect(screen.getByTestId('avatar')).toHaveAttribute('data-user-id', 'user_ada');
    expect(screen.getByTestId('desk-problem-share-mode')).toHaveTextContent('Internal note');
    expect(screen.getByText('Only your team sees it, so agents can pass it on themselves.')).toBeInTheDocument();
    expect(textbox()).toHaveValue('Pay with PayPal until the fix is in.');
    expect(textbox()).toHaveAccessibleDescription('It will be posted on 3 open tickets.');
    expect(sendButton()).toBeEnabled();
    expect(sendButton().querySelector('.animate-spin')).toBeNull();
  });

  it('shows the initials when the agent has no user id', () => {
    renderBox({ meId: null });
    expect(screen.getByTestId('avatar')).toHaveAttribute('data-user-id', 'none');
  });

  it('says so when a single ticket gets it', () => {
    renderBox({ openIncidentCount: 1 });
    expect(textbox()).toHaveAccessibleDescription('It will be posted on 1 open ticket.');
  });

  it('will not share when no linked ticket is open, and warns about it', () => {
    renderBox({ openIncidentCount: 0 });

    const recipients = screen.getByText('No linked ticket is open, so there is nobody to share it with.');
    expect(recipients).toHaveClass('text-amber-600');
    expect(sendButton()).toBeDisabled();
    fireEvent.keyDown(textbox(), { key: 'Enter', ctrlKey: true });
    expect(state.share).not.toHaveBeenCalled();
  });

  it('will not share an empty or blank text, and allows it again once something is typed', () => {
    renderBox({ initialText: '' });
    expect(sendButton()).toBeDisabled();

    fireEvent.change(textbox(), { target: { value: '   ' } });
    expect(sendButton()).toBeDisabled();
    fireEvent.submit(screen.getByRole('form', { name: 'Share the workaround' }));
    expect(state.share).not.toHaveBeenCalled();

    fireEvent.change(textbox(), { target: { value: 'Clear the browser cache' } });
    expect(textbox()).toHaveValue('Clear the browser cache');
    expect(sendButton()).toBeEnabled();
  });

  it('shares the trimmed text as an internal note, says on how many tickets, and closes', () => {
    const { onClose } = renderBox({ initialText: '  Pay with PayPal  ' });

    fireEvent.click(sendButton());

    expect(state.share).toHaveBeenCalledTimes(1);
    const [input, options] = lastCall();
    expect(input).toEqual({ id: 'dprob_1', body: 'Pay with PayPal', visibility: 'note' });
    expect(onClose).not.toHaveBeenCalled();

    options.onSuccess?.(shared('note', 3, 0));
    expect(state.toastSuccess).toHaveBeenCalledWith('Note added to 3 tickets');
    expect(state.toastWarning).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('switches to a reply to the customers in the mode menu, and shares it as one', async () => {
    const user = userEvent.setup();
    const { onClose } = renderBox({ openIncidentCount: 7 });

    await user.click(screen.getByTestId('desk-problem-share-mode'));
    expect(screen.getByRole('menuitemradio', { name: /Internal note/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemradio', { name: /Reply to the customer/ }));

    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByTestId('desk-problem-share-mode')).toHaveTextContent('Reply to the customer');
    expect(screen.getByText('Sent to each customer on the channel of their ticket.')).toBeInTheDocument();

    fireEvent.click(sendButton());
    const [input, options] = lastCall();
    expect(input).toEqual({ id: 'dprob_1', body: 'Pay with PayPal until the fix is in.', visibility: 'reply' });

    options.onSuccess?.(shared('reply', 5, 2));
    expect(state.toastSuccess).toHaveBeenCalledWith('Reply sent on 5 tickets');
    expect(state.toastWarning).toHaveBeenCalledWith('2 more open tickets were left out; share again to reach them.');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shares with Ctrl+Enter or Cmd+Enter, but not with Enter alone, another key or while composing', () => {
    renderBox();

    fireEvent.keyDown(textbox(), { key: 'Enter' });
    fireEvent.keyDown(textbox(), { key: 'a', ctrlKey: true });
    fireEvent.keyDown(textbox(), { key: 'Enter', ctrlKey: true, isComposing: true });
    expect(state.share).not.toHaveBeenCalled();

    fireEvent.keyDown(textbox(), { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(textbox(), { key: 'Enter', metaKey: true });
    expect(state.share).toHaveBeenCalledTimes(2);
    expect(state.share.mock.calls.map(([input]) => input.visibility)).toEqual(['note', 'note']);
  });

  it('shows a spinner and will not share again while the share is on its way', () => {
    state.pending = true;
    renderBox();

    expect(sendButton()).toBeDisabled();
    expect(sendButton().querySelector('.animate-spin')).not.toBeNull();
    fireEvent.keyDown(textbox(), { key: 'Enter', ctrlKey: true });
    expect(state.share).not.toHaveBeenCalled();
  });

  it('closes without sharing on Cancel', () => {
    const { onClose } = renderBox();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(state.share).not.toHaveBeenCalled();
  });

  it.each([
    ['the refusal in words when the server gives a reason it knows', refusal('workaround_required'), 'A known error needs a workaround or a root cause.'],
    ['the general refusal when a conflict comes without a reason', refusal(null), 'That change is not allowed.'],
    ["the server's message for a reason it has no words for", refusal('no_open_tickets', 'Nothing left to share with.'), 'Nothing left to share with.'],
    [
      "the server's message for any other error",
      new ApiError('Bad gateway', 502, { error: { code: 'BAD_GATEWAY', message: 'Try again in a minute.' } }),
      'Try again in a minute.',
    ],
    ['a general message for an unknown reason without a message', refusal('no_open_tickets'), 'The workaround could not be shared.'],
    ['a general message when the request never reached the server', new Error('Failed to fetch'), 'The workaround could not be shared.'],
  ])('shows %s, and stays open', (_case, err, message) => {
    const { onClose } = renderBox();
    fireEvent.click(sendButton());

    lastCall()[1].onError?.(err);

    expect(state.toastError).toHaveBeenCalledWith(message);
    expect(state.toastSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
