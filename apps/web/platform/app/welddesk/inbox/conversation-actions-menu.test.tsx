/**
 * The conversation header's Actions menu: Assign and Translate always, a
 * WeldFlow or WeldCRM task only when that app is installed and tasks may be
 * created, and "Create article", which drafts one and opens it in the editor.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskConversation, DeskMessage } from '@/hooks/queries/use-desk-queries';
import type { DraftArticle } from '@/hooks/queries/use-desk-knowledge-queries';
import type { TicketTaskKind } from './ticket-task-dialog';

const m = vi.hoisted(() => ({
  permissions: [] as string[],
  installed: [] as string[],
  canTranslate: false,
  messages: undefined as DeskMessage[] | undefined,
  draftArticle: { mutateAsync: vi.fn(async (_conversationId: string): Promise<DraftArticle> => ({ id: '', title: '', slug: '', status: '' })), isPending: false },
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => m.permissions.includes(permission) }),
}));
vi.mock('@/hooks/use-is-app-installed', () => ({
  useIsAppInstalled: (appCode: string) => m.installed.includes(appCode),
}));
vi.mock('@/hooks/queries/use-desk-knowledge-queries', () => ({ useCreateDraftArticle: () => m.draftArticle }));
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  useDeskConversation: () => ({ data: m.messages ? { data: { messages: m.messages } } : undefined }),
}));
vi.mock('./translation/translation-state', () => ({ useDeskTranslationAvailable: () => m.canTranslate }));
// The menu's other pieces have their own tests: here they show that they were rendered.
vi.mock('./assign-submenu', () => ({
  AssignSubmenu: ({ conversation }: { conversation: DeskConversation }) => <div data-testid="assign-submenu">{conversation.id}</div>,
}));
vi.mock('./translation/translate-toggle', () => ({
  TranslateMenuItem: ({ conversationId }: { conversationId: string }) => <div data-testid="translate-item">{conversationId}</div>,
}));
vi.mock('./ticket-task-dialog', () => ({
  TicketTaskDialog: (props: {
    kind: TicketTaskKind;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    conversation: DeskConversation;
    defaultTitle: string;
    defaultDescription: string;
  }) => (
    <div data-testid="ticket-task-dialog" data-kind={props.kind} data-open={String(props.open)}>
      <span data-testid="task-title">{props.defaultTitle}</span>
      <span data-testid="task-description">{props.defaultDescription}</span>
      <button type="button" onClick={() => props.onOpenChange(false)}>
        close
      </button>
    </div>
  ),
}));

import { ConversationActionsMenu } from './conversation-actions-menu';

const tt = en.helpdesk.ticketTasks;
const tk = en.helpdesk.knowledgeInbox;

const conversation = {
  id: 'dconv_1',
  conversationNumber: 42,
  title: 'Charged twice',
  name: 'Pieter Visser',
  email: 'pieter@example.com',
} as unknown as DeskConversation;

function message(overrides: Partial<DeskMessage>): DeskMessage {
  return { id: 'dmsg_1', kind: 'message', authorType: 'visitor', body: null, ...overrides } as DeskMessage;
}

function renderMenu(children?: ReactNode) {
  render(<ConversationActionsMenu conversation={conversation}>{children}</ConversationActionsMenu>);
  fireEvent.keyDown(screen.getByTestId('desk-inbox-conversation-actions'), { key: 'Enter' });
}

beforeEach(() => {
  m.permissions = [];
  m.installed = [];
  m.canTranslate = false;
  m.messages = undefined;
  m.draftArticle = { mutateAsync: vi.fn(async (_conversationId: string): Promise<DraftArticle> => ({ id: 'art_1', title: 'Charged twice', slug: 'charged-twice', status: 'draft' })), isPending: false };
  m.push.mockReset();
  m.toast.success.mockReset();
  m.toast.error.mockReset();
});
afterEach(cleanup);

describe('ConversationActionsMenu', () => {
  it('always offers Assign and Translate for the conversation, and nothing more without permissions or apps', () => {
    renderMenu();

    expect(screen.getByTestId('desk-inbox-conversation-actions')).toHaveTextContent(tt.actionsMenu);
    expect(screen.getByTestId('assign-submenu')).toHaveTextContent('dconv_1');
    expect(screen.getByTestId('translate-item')).toHaveTextContent('dconv_1');
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.queryByTestId('desk-inbox-create-task')).toBeNull();
    expect(screen.queryByTestId('desk-inbox-create-crm-task')).toBeNull();
    expect(screen.queryByTestId('desk-inbox-create-article')).toBeNull();
  });

  it.each<[string, () => void, ReactNode]>([
    ['translating is available', () => { m.canTranslate = true; }, null],
    ['a WeldFlow task can be created', () => { m.permissions = ['tasks:create']; m.installed = ['weldflow']; }, null],
    ['a WeldCRM task can be created', () => { m.permissions = ['tasks:create']; m.installed = ['weldcrm']; }, null],
    ['an article can be created', () => { m.permissions = ['articles:create']; }, null],
    ['the header adds its own items', () => undefined, <div key="extra" data-testid="extra-item">More</div>],
  ])('puts a separator under Assign when %s', (_case, arrange, children) => {
    arrange();
    renderMenu(children);

    expect(screen.getByRole('separator')).toBeInTheDocument();
  });

  it('shows the header’s own items at the end of the menu', () => {
    renderMenu(<div data-testid="extra-item">More</div>);

    expect(screen.getByTestId('extra-item')).toBeInTheDocument();
  });

  it('offers no WeldFlow task when WeldFlow is not installed, even with the permission', () => {
    m.permissions = ['tasks:create'];
    m.installed = ['weldcrm'];
    renderMenu();

    expect(screen.queryByTestId('desk-inbox-create-task')).toBeNull();
    expect(screen.getByTestId('desk-inbox-create-crm-task')).toHaveTextContent(tt.createCrmTask);
  });

  it('offers no task at all without permission to create tasks, even with both apps installed', () => {
    m.installed = ['weldflow', 'weldcrm'];
    renderMenu();

    expect(screen.queryByTestId('desk-inbox-create-task')).toBeNull();
    expect(screen.queryByTestId('desk-inbox-create-crm-task')).toBeNull();
    expect(screen.queryByTestId('ticket-task-dialog')).toBeNull();
  });

  it('opens the WeldFlow task dialog prefilled from the ticket and its latest customer message', () => {
    m.permissions = ['tasks:create'];
    m.installed = ['weldflow', 'weldcrm'];
    m.messages = [
      message({ id: 'dmsg_1', body: 'Hello?' }),
      message({ id: 'dmsg_2', authorType: 'agent', body: 'How can I help?' }),
      message({ id: 'dmsg_3', body: 'I was charged twice.' }),
    ];
    renderMenu();
    expect(screen.queryByTestId('ticket-task-dialog')).toBeNull();

    fireEvent.click(screen.getByTestId('desk-inbox-create-task'));

    const dialog = screen.getByTestId('ticket-task-dialog');
    expect(dialog).toHaveAttribute('data-kind', 'flow');
    expect(dialog).toHaveAttribute('data-open', 'true');
    expect(screen.getByTestId('task-title')).toHaveTextContent('#42 Charged twice');
    expect(screen.getByTestId('task-description')).toHaveTextContent(`${tt.latestCustomerMessage}: I was charged twice.`);
  });

  it('opens the WeldCRM task dialog, with no description while the thread is not loaded', () => {
    m.permissions = ['tasks:create'];
    m.installed = ['weldcrm'];
    renderMenu();

    fireEvent.click(screen.getByTestId('desk-inbox-create-crm-task'));

    expect(screen.getByTestId('ticket-task-dialog')).toHaveAttribute('data-kind', 'crm');
    expect(screen.getByTestId('task-title')).toHaveTextContent('#42 Charged twice');
    expect(screen.getByTestId('task-description')).toBeEmptyDOMElement();
  });

  it('keeps the task dialog mounted, closed, after it is dismissed', () => {
    m.permissions = ['tasks:create'];
    m.installed = ['weldflow'];
    renderMenu();
    fireEvent.click(screen.getByTestId('desk-inbox-create-task'));

    fireEvent.click(screen.getByRole('button', { name: 'close' }));

    const dialog = screen.getByTestId('ticket-task-dialog');
    expect(dialog).toHaveAttribute('data-open', 'false');
    expect(dialog).toHaveAttribute('data-kind', 'flow');
  });

  it('drafts an article from the conversation and opens it in the editor', async () => {
    m.permissions = ['articles:create'];
    renderMenu();

    const item = screen.getByTestId('desk-inbox-create-article');
    expect(item).toHaveTextContent(tk.createArticle);
    expect(item).toHaveAttribute('title', tk.createArticleHint);
    fireEvent.click(item);

    expect(m.draftArticle.mutateAsync).toHaveBeenCalledWith('dconv_1');
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/welddesk/help-center/articles/art_1/edit'));
    expect(m.toast.success).toHaveBeenCalledWith(tk.articleCreated);
  });

  it('says so when the article could not be drafted, and stays put', async () => {
    m.permissions = ['articles:create'];
    m.draftArticle.mutateAsync.mockRejectedValueOnce(new Error('no AI credits'));
    renderMenu();

    fireEvent.click(screen.getByTestId('desk-inbox-create-article'));

    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(tk.createArticleFailed));
    expect(m.push).not.toHaveBeenCalled();
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it('disables Create article while a draft is being written', () => {
    m.permissions = ['articles:create'];
    m.draftArticle.isPending = true;
    renderMenu();

    const item = screen.getByTestId('desk-inbox-create-article');
    expect(item).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(item);
    expect(m.draftArticle.mutateAsync).not.toHaveBeenCalled();
  });
});
