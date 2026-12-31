import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { en } from '@weldsuite/i18n/locales/en';
import type { ReactNode } from 'react';

/** What a mail being written does with its draft, on each of the surfaces it can be written in. */

interface SurfaceProps {
  testIdPrefix?: string;
  editorRef: React.RefObject<HTMLDivElement | null>;
  onBodyInput: (html: string, text: string) => void;
  onBodyBlur: (html: string) => void;
  onAttachedFilesChange: (update: (files: unknown[]) => unknown[]) => void;
  attachedFiles: { name: string }[];
  onClose: () => void;
  onDiscard?: () => void;
  onExpand?: () => void;
  onMinimize?: () => void;
  onSend: () => void;
  setToRecipients: (to: string[]) => void;
  toRecipients: string[];
  allowSchedule?: boolean;
  bodyExtras?: ReactNode;
}

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  send: vi.fn(),
  forward: vi.fn(),
  reply: vi.fn(),
  drafts: { create: vi.fn(), update: vi.fn(), delete: vi.fn(), get: vi.fn() },
  post: vi.fn(),
  search: new URLSearchParams(),
  attachments: [] as Record<string, unknown>[],
}));

vi.mock('./compose-surface', () => ({
  ComposeSurface: (props: SurfaceProps) => (
    <div data-testid={`surface-${props.testIdPrefix ?? 'page'}`}>
      <span data-testid="to">{props.toRecipients.join(',')}</span>
      <div
        data-testid="editor"
        ref={props.editorRef}
        onInput={(e) => props.onBodyInput(e.currentTarget.innerHTML, e.currentTarget.textContent ?? '')}
      />
      <span data-testid="files">{props.attachedFiles.map((f) => f.name).join(',')}</span>
      <button type="button" onClick={() => props.onAttachedFilesChange((prev) => [...prev, new File(['x'], 'plan.pdf')])}>attach</button>
      <button type="button" onClick={() => props.setToRecipients(['kim@example.com'])}>add-to</button>
      <button type="button" onClick={props.onClose}>close</button>
      <button type="button" onClick={props.onDiscard}>discard</button>
      <button type="button" onClick={props.onExpand}>expand</button>
      <button type="button" onClick={props.onMinimize}>minimize</button>
      <button type="button" onClick={props.onSend}>send</button>
      {props.bodyExtras}
    </div>
  ),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/lib/router', () => {
  const router = { push: mocks.push, replace: vi.fn() };
  return {
    useRouter: () => router,
    useParams: () => ({ accountId: 'acc_1', labelSlug: 'inbox' }),
    useSearchParams: () => mocks.search,
    usePathname: () => '/weldmail/acc_1/inbox/msg_1',
  };
});
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, locale: 'en', plural: (n: number) => String(n) }) };
});
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => false, isModuleOffered: () => true }));
vi.mock('@/lib/api/use-app-api', () => {
  const empty = () => Promise.resolve({ data: [] });
  const anything: object = new Proxy({}, { get: () => empty });
  const api = new Proxy({}, { get: (_target, key) => (key === 'mailDrafts' ? mocks.drafts : anything) });
  const client = { post: mocks.post, get: empty };
  return { useAppApi: () => api, useAppApiClient: () => ({ getClient: () => Promise.resolve(client) }) };
});
vi.mock('../lib/api-client', () => ({
  mailApi: {
    messages: { send: mocks.send, forward: mocks.forward, reply: mocks.reply },
    labels: { list: () => Promise.resolve({ success: true, data: [] }) },
  },
}));
vi.mock('../lib/use-follow-up-after-send', () => ({ useFollowUpAfterSend: () => () => Promise.resolve() }));
vi.mock('./compose-signature', () => ({ useComposeSignature: () => ({ signatures: [] }) }));
vi.mock('./thread-summary', () => ({ ThreadSummary: () => null }));
vi.mock('./follow-up-notice', () => ({ FollowUpNotice: () => null }));
vi.mock('./isolated-html-content', () => ({ IsolatedHtmlContent: () => null }));
vi.mock('./customer-detail-panel', () => ({ CustomerDetailPanel: () => null }));
vi.mock('@/app/weldcrm/task-dialog', () => ({ TaskDialog: () => null }));
vi.mock('@/hooks/queries/use-mail-queries', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    useMailAccounts: () => ({ data: { data: [{ id: 'acc_1', email: 'me@example.com', isDefault: true }] } }),
    useMailAttachments: () => ({ data: { data: mocks.attachments } }),
  };
});

import { ComposeProvider, useComposeSafe } from '@/contexts/compose-context';
import { FloatingComposePanel } from './floating-compose-panel';
import { MessageDetail } from './message-detail';
import ComposePage from '../[accountId]/[labelSlug]/compose/page';

type Compose = NonNullable<ReturnType<typeof useComposeSafe>>;
let compose: Compose;
function ComposeProbe() {
  const value = useComposeSafe();
  if (value) compose = value;
  return null;
}

function show(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ComposeProvider>
        <ComposeProbe />
        {children}
      </ComposeProvider>
    </QueryClientProvider>,
  );
}

const click = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })));
const write = (html: string) =>
  act(async () => {
    const editor = screen.getByTestId('editor');
    editor.innerHTML = html;
    fireEvent.input(editor);
  });

const original = (id: string, subject = 'Quote') => ({
  id,
  messageId: `<${id}@example.com>`,
  subject,
  from: 'Lee <lee@example.com>',
  fromEmail: 'lee@example.com',
  to: ['me@example.com'],
  cc: [],
  bcc: [],
  bodyText: 'Here it is',
  bodyHtml: '',
  preview: '',
  date: new Date('2026-12-01T10:00:00Z'),
  isRead: true,
  isStarred: false,
  isImportant: false,
  isDraft: false,
  isSpam: false,
  isDeleted: false,
  hasAttachments: true,
  size: 1,
  labels: ['INBOX'],
  folder: 'Inbox',
});
const NO_MESSAGES: never[] = [];
const detail = (id = 'msg_1') => <MessageDetail thread={NO_MESSAGES} key={id} message={original(id)} accountId="acc_1" folder="inbox" threadId={id} />;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.search = new URLSearchParams();
  mocks.attachments = [{ id: 'att_1', fileName: 'offer.pdf', isInline: false, contentType: 'application/pdf', size: 3 }];
  mocks.drafts.create.mockResolvedValue({ data: { id: 'draft_1' } });
  mocks.drafts.update.mockResolvedValue({ data: {} });
  mocks.drafts.delete.mockResolvedValue({});
  mocks.post.mockResolvedValue({ uploadUrl: 'https://mock-upload.test/put', uploadToken: 't', fileKey: 'workspaces/o/mail-attachments/plan.pdf' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  for (const send of [mocks.send, mocks.forward, mocks.reply]) send.mockResolvedValue({ success: true, data: { messageId: 'sent_1' } });
});

describe('the floating panel', () => {
  const open = async () => {
    show(<FloatingComposePanel />);
    await act(async () => compose.openCompose({}));
  };

  it('stays open with the mail in it when the draft could not be saved', async () => {
    mocks.drafts.create.mockRejectedValueOnce(new Error('offline'));
    await open();
    await write('Hello');
    await click('close');
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(en.mail.floatingCompose.failedToSaveDraft));
    expect(screen.getByTestId('editor').innerHTML).toBe('Hello');
    await click('close');
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    expect(mocks.success).toHaveBeenCalledWith(en.mail.floatingCompose.draftSaved);
  });

  it('keeps a mail that only has a file, with the file', async () => {
    await open();
    await click('attach');
    await click('close');
    await waitFor(() => expect(mocks.drafts.create).toHaveBeenCalled());
    const [draft] = mocks.drafts.create.mock.calls[0];
    expect(draft.attachmentIds).toEqual([expect.stringContaining('workspaces/o/mail-attachments/plan.pdf?name=plan.pdf')]);
  });

  it('sends a forward with its original, without text of its own', async () => {
    show(<FloatingComposePanel />);
    await act(async () =>
      compose.openCompose({ subject: 'Fwd: Quote', forward: { messageId: 'msg_1', asAttachment: false, excludedAttachmentIds: [] } }),
    );
    expect(screen.getByText(en.mail.messageDetail.forwardedOriginalNote)).toBeInTheDocument();
    await click(en.mail.messageDetail.removeAttachment);
    expect(screen.queryByText('offer.pdf')).toBeNull();
    await click('add-to');
    await click('send');
    await waitFor(() => expect(mocks.forward).toHaveBeenCalled());
    expect(mocks.forward).toHaveBeenCalledWith(
      'acc_1',
      'msg_1',
      expect.objectContaining({ to: ['kim@example.com'], subject: 'Fwd: Quote', excludeAttachmentIds: ['att_1'] }),
    );
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe('the compose page', () => {
  it('stays open when the draft could not be saved', async () => {
    mocks.drafts.create.mockRejectedValueOnce(new Error('offline'));
    show(<ComposePage accountId="acc_1" labelSlug="inbox" />);
    await write('Hello');
    await click('close');
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(en.mail.composePage.failedToSaveDraft));
    expect(mocks.push).not.toHaveBeenCalled();
    await click('close');
    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
  });

  it('opens a stored draft without the scripting in it', async () => {
    mocks.search = new URLSearchParams('draftId=draft_8');
    mocks.drafts.get.mockResolvedValue({
      data: { id: 'draft_8', htmlBody: '<p>Saved</p><img src="x" onerror="x()"><style>p{}</style>', attachmentIds: [] },
    });
    show(<ComposePage accountId="acc_1" labelSlug="drafts" />);
    await waitFor(() => expect(screen.getByTestId('editor').textContent).toBe('Saved'));
    expect(screen.getByTestId('editor').innerHTML).not.toMatch(/onerror|<style/);
  });

  it('opens a draft of a forward with its files and its original', async () => {
    mocks.search = new URLSearchParams('draftId=draft_9');
    mocks.drafts.get.mockResolvedValue({
      data: {
        id: 'draft_9',
        to: ['kim@example.com'],
        subject: 'Fwd: Quote',
        htmlBody: '<p>FYI</p>',
        isForward: true,
        originalMessageId: 'msg_1',
        attachmentIds: ['workspaces/o/mail-attachments/a.pdf?name=a.pdf&type=application%2Fpdf&size=4', 'mupl_1'],
      },
    });
    show(<ComposePage accountId="acc_1" labelSlug="drafts" />);
    await waitFor(() => expect(screen.getByTestId('files').textContent).toBe('a.pdf'));
    expect(screen.getByText('offer.pdf')).toBeInTheDocument();
    await click('attach');
    await click('close');
    await waitFor(() => expect(mocks.drafts.update).toHaveBeenCalled());
    const [id, draft] = mocks.drafts.update.mock.calls[0];
    expect(id).toBe('draft_9');
    expect(draft).toMatchObject({ isForward: true, originalMessageId: 'msg_1' });
    // The file compose can't show stays on the draft too.
    expect(draft.attachmentIds).toHaveLength(3);
    expect(draft.attachmentIds[0]).toBe('mupl_1');
  });
});

describe('the reply box', () => {
  const reply = () => act(async () => fireEvent.click(screen.getAllByRole('button', { name: en.mail.compose.reply })[0]));
  const forward = () => act(async () => fireEvent.click(screen.getAllByRole('button', { name: en.mail.compose.forward })[0]));

  it('makes no draft when nothing was written', async () => {
    show(detail());
    await reply();
    await click('close');
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    expect(mocks.drafts.create).not.toHaveBeenCalled();
  });

  it.each(['close', 'reply'])('keeps the text as a draft of the reply (%s)', async (how) => {
    show(detail());
    await reply();
    await write('Thanks');
    if (how === 'close') await click('close');
    else await reply();
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    expect(mocks.drafts.create).toHaveBeenCalledTimes(1);
    expect(mocks.drafts.create.mock.calls[0][0]).toMatchObject({
      accountId: 'acc_1',
      inReplyTo: '<msg_1@example.com>',
      htmlBody: 'Thanks',
      to: ['lee@example.com'],
      isForward: false,
    });
  });

  it('stays open when the draft could not be saved', async () => {
    mocks.drafts.create.mockRejectedValueOnce(new Error('offline'));
    show(detail());
    await reply();
    await write('Thanks');
    await click('close');
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(en.mail.composePage.failedToSaveDraft));
    expect(screen.getByTestId('editor').innerHTML).toBe('Thanks');
  });

  it('keeps the text when another mail is opened', async () => {
    const view = show(detail());
    await reply();
    await write('Thanks');
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ComposeProvider>{detail('msg_2')}</ComposeProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mocks.drafts.create).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('editor')).toBeNull();
  });

  it('starts a new draft for the next reply after one was kept', async () => {
    show(detail());
    await reply();
    await write('One');
    await click('close');
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    await reply();
    await write('Two');
    await click('close');
    await waitFor(() => expect(mocks.drafts.create).toHaveBeenCalledTimes(2));
    expect(mocks.drafts.update).not.toHaveBeenCalled();
  });

  it('throws the text away only on discard', async () => {
    show(detail());
    await reply();
    await write('Thanks');
    await click('discard');
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    expect(mocks.drafts.create).not.toHaveBeenCalled();
  });

  it('hands a forward over with its original', async () => {
    show(detail());
    await forward();
    await click(en.mail.messageDetail.removeAttachment);
    await write('FYI');
    await click('expand');
    expect(compose.composeData).toMatchObject({
      subject: 'Fwd: Quote',
      body: 'FYI',
      forward: { messageId: 'msg_1', asAttachment: false, excludedAttachmentIds: ['att_1'] },
    });
    expect(mocks.push).toHaveBeenCalledWith(expect.stringContaining('/weldmail/acc_1/inbox/compose'));
  });

  it('opens a forward in the panel with its original', async () => {
    show(detail());
    await forward();
    await click('minimize');
    expect(compose.isComposeOpen).toBe(true);
    expect(compose.composeData.forward?.messageId).toBe('msg_1');
  });
});
