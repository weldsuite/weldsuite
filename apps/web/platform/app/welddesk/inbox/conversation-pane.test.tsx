import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConversationPane } from './conversation-pane';

const state = vi.hoisted(() => ({
  conversation: undefined as Record<string, unknown> | undefined,
  person: undefined as { firstName: string; lastName: string } | undefined,
  emailPerson: undefined as { firstName: string; lastName: string } | undefined,
  weldAgentOpen: false,
  variables: undefined as Record<string, unknown> | undefined,
  usePerson: vi.fn(),
  usePeopleByEmails: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u1', fullName: 'Agent Smith', firstName: 'Agent' } }) }));
vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  deskKeys: { conversationDetail: (id: string) => ['desk', id] },
  useDeskConversation: () => ({ data: state.conversation ? { data: state.conversation } : undefined, isLoading: false, isError: false }),
  useReplyToDeskConversation: () => ({ mutate: vi.fn() }),
  useForwardDeskConversation: () => ({ mutateAsync: vi.fn() }),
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
  ConversationHeader: (props: { detailsOpen?: boolean; onToggleDetails?: () => void }) =>
    props.onToggleDetails ? (
      <button type="button" onClick={props.onToggleDetails}>
        toggle-details:{String(props.detailsOpen)}
      </button>
    ) : null,
}));
vi.mock('./messages-timeline', () => ({ MessagesTimeline: () => null }));
vi.mock('./composer', () => ({
  Composer: (props: { savedReplyVariables: Record<string, unknown> }) => {
    state.variables = props.savedReplyVariables;
    return null;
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

let observerCallback: ((entries: { contentRect: { width: number } }[]) => void) | undefined;
const disconnect = vi.fn();

function setWidth(width: number) {
  act(() => observerCallback?.([{ contentRect: { width } }]));
}

beforeEach(() => {
  observerCallback = undefined;
  state.conversation = { id: 'dconv_1', name: 'Visitor', email: 'visitor@example.com', conversationNumber: 12, messages: [] };
  state.person = undefined;
  state.emailPerson = undefined;
  state.weldAgentOpen = false;
  state.variables = undefined;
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
    render(<ConversationPane conversationId="dconv_1" />);
    setWidth(1000);
    expect(screen.getByText('customer-panel')).toBeTruthy();
    expect(screen.getByTestId('customer-panel').dataset.overlay).toBe('false');
    expect(screen.getByTestId('customer-panel').dataset.pinned).toBe('true');
    expect(screen.queryByText(/toggle-details/)).toBeNull();
  });

  it('hides the panel on a narrow pane and lets the header toggle open and close it', () => {
    render(<ConversationPane conversationId="dconv_1" />);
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
    render(<ConversationPane conversationId="dconv_1" />);
    setWidth(700);
    fireEvent.click(screen.getByText(/toggle-details/));
    fireEvent.click(screen.getByText('close-panel'));
    setWidth(1000);
    expect(screen.getByTestId('customer-panel').dataset.pinned).toBe('true');
  });

  it('keeps the panel closed while WeldAgent is open and disconnects the observer on unmount', () => {
    state.weldAgentOpen = true;
    const { unmount } = render(<ConversationPane conversationId="dconv_1" />);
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
    render(<ConversationPane conversationId="dconv_1" />);
    expect(state.variables).toMatchObject({ customer: { name: 'Ada Lovelace', firstName: 'Ada' } });
  });

  it('falls back to the person found by the visitor email', () => {
    state.emailPerson = { firstName: 'Grace', lastName: 'Hopper' };
    render(<ConversationPane conversationId="dconv_1" />);
    expect(state.usePeopleByEmails).toHaveBeenCalledWith(['visitor@example.com'], true);
    expect(state.variables).toMatchObject({ customer: { name: 'Grace Hopper', firstName: 'Grace' } });
  });
});
