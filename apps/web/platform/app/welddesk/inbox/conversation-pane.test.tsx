import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { Provider } from 'jotai';
import { act, cleanup, fireEvent, render as renderBare, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import type { ComposerEmail, ComposerTab } from './composer';
import { ConversationPane } from './conversation-pane';

const state = vi.hoisted(() => ({
  conversation: undefined as Record<string, unknown> | undefined,
  person: undefined as { firstName: string; lastName: string } | undefined,
  emailPerson: undefined as { firstName: string; lastName: string } | undefined,
  loadError: undefined as unknown,
  refetch: vi.fn(),
  weldAgentOpen: false,
  variables: undefined as Record<string, unknown> | undefined,
  usePerson: vi.fn(),
  usePeopleByEmails: vi.fn(),
  replyMutate: vi.fn(),
  forwardMutateAsync: vi.fn(),
  composer: undefined as
    | {
        email?: ComposerEmail;
        initialTab?: ComposerTab;
        onClose?: () => void;
        onSend: (kind: 'message' | 'note', body: string, attachments?: unknown[], options?: { cc?: string[]; mentions?: string[] }) => void;
      }
    | undefined,
  retry: undefined as ((message: Record<string, unknown>) => void) | undefined,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u1', fullName: 'Agent Smith', firstName: 'Agent' } }) }));
vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  deskKeys: { conversationDetail: (id: string) => ['desk', id] },
  useDeskConversation: () => ({
    data: state.conversation ? { data: state.conversation } : undefined,
    isPending: false,
    isError: state.loadError !== undefined,
    error: state.loadError,
    refetch: state.refetch,
  }),
  useDiscardDeskMessage: () => vi.fn(),
  useReplyToDeskConversation: () => ({ mutate: state.replyMutate }),
  useForwardDeskConversation: () => ({ mutateAsync: state.forwardMutateAsync }),
}));
vi.mock('@/hooks/queries/use-desk-workspace-members', () => ({ useDeskWorkspaceMembers: () => ({ data: [] }) }));
vi.mock('@/hooks/welddesk/use-desk-live', () => ({
  useDeskConversationRoom: () => ({ visitorOnline: false, typing: [], stopTyping: vi.fn(), notifyTyping: vi.fn() }),
}));
vi.mock('@/hooks/use-weldagent-drawer-open', () => ({ useWeldAgentDrawerOpen: () => [state.weldAgentOpen] }));
vi.mock('@/hooks/use-page-side-panel', () => ({ useReportPageSidePanel: vi.fn() }));
vi.mock('@/contexts/unified-notification-context', () => ({
  useUnifiedNotifications: () => ({ notifications: [], markAsRead: vi.fn() }),
}));
vi.mock('@/components/objects/person/use-person-data', () => ({
  usePerson: (...args: unknown[]) => state.usePerson(...args),
  usePeopleByEmails: (...args: unknown[]) => state.usePeopleByEmails(...args),
}));
vi.mock('./translation/translation-state', () => ({ useTakeDraftTranslation: () => () => ({}) }));
vi.mock('./conversation-header', () => ({
  ConversationHeader: (props: { detailsOpen?: boolean; onToggleDetails?: () => void; liveCall?: boolean }) => (
    <>
      <span data-testid="header-live">{String(props.liveCall)}</span>
      {props.onToggleDetails ? (
        <button type="button" onClick={props.onToggleDetails}>
          toggle-details:{String(props.detailsOpen)}
        </button>
      ) : null}
    </>
  ),
}));
vi.mock('./messages-timeline', () => ({
  MessagesTimeline: (props: { footer?: ReactNode; onRetry: (message: Record<string, unknown>) => void }) => {
    state.retry = props.onRetry;
    return <div data-testid="timeline-footer">{props.footer}</div>;
  },
}));
vi.mock('./composer', () => ({
  Composer: (props: NonNullable<typeof state.composer> & { savedReplyVariables: Record<string, unknown> }) => {
    state.variables = props.savedReplyVariables;
    state.composer = props;
    return <div data-testid="composer" />;
  },
}));
vi.mock('./customer-panel', () => ({
  CustomerPanel: (props: { onClose: () => void; overlay?: boolean; pinned?: boolean }) => (
    <div data-testid="customer-panel" data-overlay={props.overlay ? 'true' : 'false'} data-pinned={props.pinned ? 'true' : 'false'}>
      <span>customer-panel</span>
      <button type="button" onClick={props.onClose}>
        close-panel
      </button>
    </div>
  ),
}));

// Each test starts without drafts or open reply boxes.
const render = (ui: ReactNode) => renderBare(ui, { wrapper: ({ children }) => <Provider>{children}</Provider> });

let observerCallback: ((entries: { contentRect: { width: number } }[]) => void) | undefined;
const disconnect = vi.fn();

function setWidth(width: number) {
  act(() => observerCallback?.([{ contentRect: { width } }]));
}

beforeEach(() => {
  observerCallback = undefined;
  state.conversation = { id: 'dconv_1', name: 'Visitor', email: 'visitor@example.com', conversationNumber: 12, messages: [] };
  state.loadError = undefined;
  state.person = undefined;
  state.emailPerson = undefined;
  state.weldAgentOpen = false;
  state.variables = undefined;
  state.composer = undefined;
  state.retry = undefined;
  state.usePerson.mockImplementation(() => ({ data: state.person ? { data: state.person } : undefined }));
  state.usePeopleByEmails.mockImplementation(() => ({ data: state.emailPerson ? { data: [state.emailPerson] } : undefined }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: (entries: { contentRect: { width: number } }[]) => void) {
        observerCallback = cb;
      }
      observe() {}
      disconnect() {
        disconnect();
      }
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('ConversationPane details panel', () => {
  it('pins the panel on a wide pane, with no toggle in the header', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    setWidth(1000);
    expect(screen.getByText('customer-panel')).toBeTruthy();
    expect(screen.getByTestId('customer-panel').dataset.overlay).toBe('false');
    expect(screen.getByTestId('customer-panel').dataset.pinned).toBe('true');
    expect(screen.queryByText(/toggle-details/)).toBeNull();
  });

  it('hides the panel on a narrow pane and lets the header toggle open and close it', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    setWidth(700);
    expect(screen.queryByText('customer-panel')).toBeNull();

    fireEvent.click(screen.getByText(/toggle-details/));
    expect(screen.getByText('customer-panel')).toBeTruthy();
    // Too narrow to share: the panel lies over the thread instead of squeezing it, and can be closed.
    expect(screen.getByTestId('customer-panel').dataset.overlay).toBe('true');
    expect(screen.getByTestId('customer-panel').dataset.pinned).toBe('false');

    fireEvent.click(screen.getByText('close-panel'));
    expect(screen.queryByText('customer-panel')).toBeNull();
  });

  it('pins the panel again once the pane is wide enough, even after it was closed', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    setWidth(700);
    fireEvent.click(screen.getByText(/toggle-details/));
    fireEvent.click(screen.getByText('close-panel'));
    setWidth(1000);
    expect(screen.getByTestId('customer-panel').dataset.pinned).toBe('true');
  });

  it('keeps the panel closed while WeldAgent is open and disconnects the observer on unmount', () => {
    state.weldAgentOpen = true;
    const { unmount } = render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    setWidth(1200);
    expect(screen.queryByText('customer-panel')).toBeNull();
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});

describe('ConversationPane saved reply variables', () => {
  it('uses the linked person name', () => {
    state.conversation = { ...state.conversation, contactId: 'per_1' };
    state.person = { firstName: 'Ada', lastName: 'Lovelace' };
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(state.variables).toMatchObject({ customer: { name: 'Ada Lovelace', firstName: 'Ada' } });
  });

  it('falls back to the person found by the visitor email', () => {
    state.emailPerson = { firstName: 'Grace', lastName: 'Hopper' };
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(state.usePeopleByEmails).toHaveBeenCalledWith(['visitor@example.com'], true);
    expect(state.variables).toMatchObject({ customer: { name: 'Grace Hopper', firstName: 'Grace' } });
  });
});

describe('ConversationPane on an email conversation', () => {
  const customerEmail = {
    id: 'dmsg_customer',
    kind: 'message',
    authorType: 'visitor',
    body: 'I was charged twice.',
    metadata: { helpdeskAddress: 'support@weldsuite.eu', emailTo: ['support@weldsuite.eu'], emailCc: ['finance@example.com'] },
  };

  beforeEach(() => {
    state.conversation = {
      id: 'dconv_1',
      channel: 'email',
      name: 'Pieter Visser',
      email: 'pieter@example.com',
      conversationNumber: 12,
      messages: [customerEmail],
    };
  });

  it('shows the reply bar under the thread until a button opens the box in its mode', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(screen.queryByTestId('composer')).toBeNull();

    fireEvent.click(screen.getByTestId('desk-email-reply-all'));

    expect(screen.queryByTestId('desk-email-reply-all')).toBeNull();
    expect(state.composer?.initialTab).toBe('reply');
    expect(state.composer?.email).toMatchObject({
      customer: { name: 'Pieter Visser', email: 'pieter@example.com' },
      replyAllCc: ['finance@example.com'],
      initialMode: 'replyAll',
    });

    act(() => state.composer?.onClose?.());
    expect(screen.getByTestId('desk-email-forward')).toBeTruthy();
  });

  it('opens an internal note on the note tab', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    fireEvent.click(screen.getByTestId('desk-email-note'));
    expect(state.composer?.initialTab).toBe('note');
    expect(state.composer?.email?.initialMode).toBe('reply');
  });

  it('forwards the newest email and says to whom', async () => {
    state.forwardMutateAsync.mockResolvedValueOnce({});
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    fireEvent.click(screen.getByTestId('desk-email-forward'));

    await act(() => state.composer?.email?.onForward({ to: ['billing@example.com'], cc: [], body: '' }));

    expect(state.forwardMutateAsync).toHaveBeenCalledWith({
      id: 'dconv_1',
      data: { messageId: 'dmsg_customer', to: ['billing@example.com'], cc: undefined, body: undefined, attachments: undefined },
    });
    expect(toast.success).toHaveBeenCalledWith('Forwarded to billing@example.com');
  });

  it('says so when a forward fails, and keeps the box open', async () => {
    state.forwardMutateAsync.mockRejectedValueOnce(new Error('denied'));
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    fireEvent.click(screen.getByTestId('desk-email-forward'));

    await expect(
      state.composer?.email?.onForward({ to: ['billing@example.com'], cc: ['anna@example.com'], body: 'FYI' }),
    ).rejects.toThrow('denied');
    expect(toast.error).toHaveBeenCalledWith("The email couldn't be forwarded");
  });

  it('sends a reply with its Cc, and a note without', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    fireEvent.click(screen.getByTestId('desk-email-reply'));

    act(() => state.composer?.onSend('message', 'Refunded.', undefined, { cc: ['finance@example.com'] }));
    act(() => state.composer?.onSend('note', 'Checked', undefined, { cc: ['finance@example.com'] }));

    expect(state.replyMutate.mock.calls[0][0].data).toMatchObject({ kind: 'message', cc: ['finance@example.com'] });
    expect(state.replyMutate.mock.calls[1][0].data.cc).toBeUndefined();
  });

  it('sends a failed reply again with the same Cc', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    act(() =>
      state.retry?.({ kind: 'message', body: 'Refunded.', clientId: 'tmp_1', metadata: { emailCc: ['finance@example.com'] } }),
    );
    expect(state.replyMutate).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 'tmp_1', data: expect.objectContaining({ cc: ['finance@example.com'] }) }),
      expect.anything(),
    );
  });
});

describe('ConversationPane live calls', () => {
  it('marks a phone call that started and has not ended as live', () => {
    state.conversation = {
      id: 'dconv_1',
      channel: 'phone',
      messages: [{ id: 'e1', kind: 'event', metadata: { event: 'call_started' } }],
    };
    const { rerender } = render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(screen.getByTestId('header-live').textContent).toBe('true');

    state.conversation = {
      ...state.conversation,
      messages: [
        { id: 'e1', kind: 'event', metadata: { event: 'call_started' } },
        { id: 'e2', kind: 'event', metadata: { event: 'call_ended' } },
      ],
    };
    rerender(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(screen.getByTestId('header-live').textContent).toBe('false');
  });
});

describe('ConversationPane note mentions', () => {
  it('sends who a note names, says who was not told, and keeps them for a retry', () => {
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    act(() => state.composer?.onSend('note', '@Bo look', undefined, { mentions: ['u_bo'] }));
    const [input, callbacks] = state.replyMutate.mock.calls[0]!;
    expect(input.data.mentions).toEqual(['u_bo']);

    act(() => callbacks.onSuccess({ data: { unnotifiedMentions: ['u_bo'] } }));
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('u_bo'));

    act(() => state.retry?.({ kind: 'note', body: '@Bo look', metadata: { mentions: ['u_bo'] }, clientId: 'c1' }));
    expect(state.replyMutate.mock.calls[1]![0].data.mentions).toEqual(['u_bo']);
  });
});

describe('ConversationPane when a read fails', () => {
  it('keeps the ticket and its reply box when it is already loaded', () => {
    state.loadError = new Error('offline');
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(screen.getByTestId('composer')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so with a retry when there is nothing to show', () => {
    state.conversation = undefined;
    state.loadError = new Error('offline');
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load conversation');
    fireEvent.click(screen.getByRole('button'));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('takes a ticket the agent may no longer read off the screen', () => {
    state.loadError = new ApiError('Forbidden', 403);
    render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(screen.queryByTestId('composer')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('ConversationPane reply box per ticket', () => {
  it('leaves the box of an email ticket open while another is read', () => {
    state.conversation = { id: 'dconv_1', channel: 'email', email: 'a@example.com', conversationNumber: 1, messages: [] };
    const { rerender } = render(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    fireEvent.click(screen.getByTestId('desk-email-note'));
    expect(state.composer?.initialTab).toBe('note');

    rerender(<ConversationPane conversationId="dconv_2" onBack={vi.fn()} />);
    expect(screen.queryByTestId('composer')).toBeNull();
    rerender(<ConversationPane conversationId="dconv_1" onBack={vi.fn()} />);
    expect(screen.getByTestId('composer')).toBeTruthy();
    expect(state.composer?.initialTab).toBe('note');
  });
});
