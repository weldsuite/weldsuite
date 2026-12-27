/**
 * The "/" saved-reply menu keeps the caret in the reply box, so the box's own
 * keys steer it: up and down move the highlight (round the ends), Enter puts
 * the highlighted reply in the box, and the box points screen readers at it.
 */

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Provider } from 'jotai';
import { act, cleanup, fireEvent, render as renderBare, screen, waitFor } from '@testing-library/react';
import type { DeskSavedReply } from '@/hooks/queries/use-desk-queries';

const saved = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined }));
const translated = vi.hoisted(() => ({ done: undefined as ((text: string) => void) | undefined }));
const upload = vi.hoisted(() => vi.fn());
const replies = vi.hoisted(() => [
  { id: 'dsr_hi', name: 'Greeting', shortcut: 'hi', content: 'Hi there' },
  { id: 'dsr_close', name: 'Anything else?', shortcut: 'close', content: 'Anything else I can help with?' },
  { id: 'dsr_refund', name: 'Refund processed', shortcut: 'refund', content: 'Your refund is on its way.' },
]);

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/router', () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }));
vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof en) => en[ns] };
});
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  useDeskSavedReplies: () => ({ data: replies as DeskSavedReply[], isLoading: false }),
  // Applying a reply fills in its variables; here it hands back the text as is.
  useApplyDeskSavedReply: () => ({
    mutateAsync: async ({ id }: { id: string }) => {
      await saved.gate;
      return replies.find((r) => r.id === id)!.content;
    },
  }),
  useUploadDeskAttachment: () => ({ mutateAsync: upload }),
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u_me' } }) }));
vi.mock('@/hooks/queries/use-desk-workspace-members', () => ({
  useDeskWorkspaceMembers: () => ({
    isLoading: false,
    data: [
      { userId: 'u_me', name: 'Me Myself', email: 'me@acme.test', picture: null, status: 'ACTIVE' },
      { userId: 'u_jane', name: 'Jane Doe', email: 'jane@acme.test', picture: null, status: 'ACTIVE' },
      { userId: 'u_john', name: 'John Poe', email: 'john@acme.test', picture: null, status: 'ACTIVE' },
      { userId: 'u_gone', name: 'Joan Gone', email: 'joan@acme.test', picture: null, status: 'SUSPENDED' },
    ],
  }),
}));
vi.mock('./translation/translate-draft-button', () => ({ 
  TranslateDraftButton: ({ onTranslated }: { onTranslated: (text: string) => void }) => {
    translated.done = onTranslated;
    return null;
  },
}));
vi.mock('./knowledge-panel', () => ({ KnowledgeButton: () => null }));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));
// WeldMail's recipients field, as a plain input: what is typed is the pending address.
vi.mock('@/app/weldmail/components/compose-recipients', () => ({
  isValidRecipient: (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()),
  withPendingInput: (recipients: string[], input: string) => (input.trim() ? [...recipients, input.trim()] : recipients),
  RecipientsRow: (props: {
    label: string;
    recipients: string[];
    input: string;
    setInput: (value: string) => void;
    testId?: string;
    error?: string;
    handleRef?: { current: { focus: () => void } | null };
  }) => (
    <div>
      <span data-testid={`${props.testId}-chips`}>{props.recipients.join(', ')}</span>
      <input
        ref={(input) => {
          if (props.handleRef) props.handleRef.current = input ? { focus: () => input.focus() } : null;
        }}
        aria-label={props.label}
        data-testid={props.testId}
        value={props.input}
        onChange={(e) => props.setInput(e.target.value)}
      />
      {props.error && <p role="alert">{props.error}</p>}
    </div>
  ),
}));

import { Composer, type ComposerEmail } from './composer';

// Each test starts without drafts.
const render = (ui: ReactNode) => renderBare(ui, { wrapper: ({ children }) => <Provider>{children}</Provider> });

function openSlashMenu() {
  render(<Composer conversationId="dconv_1" savedReplyVariables={{}} onSend={vi.fn()} />);
  const box = screen.getByTestId('desk-inbox-composer-textarea') as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: '/' } });
  return box;
}

function highlighted() {
  return document.querySelector('[cmdk-item][aria-selected="true"]');
}

afterEach(cleanup);

describe('Composer "/" menu', () => {
  it('starts on the first reply and moves the highlight with the arrow keys', async () => {
    const box = openSlashMenu();
    await waitFor(() => expect(highlighted()).toHaveTextContent('Greeting'));

    fireEvent.keyDown(box, { key: 'ArrowDown' });
    await waitFor(() => expect(highlighted()).toHaveTextContent('Anything else?'));
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    // Up from the first goes round to the last.
    await waitFor(() => expect(highlighted()).toHaveTextContent('Refund processed'));
    // The keys moved the highlight, not the caret's text.
    expect(box.value).toBe('/');
  });

  it('puts the highlighted reply in the box on Enter', async () => {
    const box = openSlashMenu();
    await waitFor(() => expect(highlighted()).toHaveTextContent('Greeting'));

    fireEvent.keyDown(box, { key: 'ArrowDown' });
    await waitFor(() => expect(highlighted()).toHaveTextContent('Anything else?'));
    fireEvent.keyDown(box, { key: 'Enter' });

    await waitFor(() => expect(box.value).toBe('Anything else I can help with?'));
    expect(highlighted()).toBeNull();
  });

  it('points screen readers at the highlighted reply', async () => {
    const box = openSlashMenu();

    fireEvent.keyDown(box, { key: 'ArrowDown' });
    await waitFor(() => {
      const option = highlighted();
      expect(option).toHaveTextContent('Anything else?');
      expect(box.getAttribute('aria-activedescendant')).toBe(option?.id);
    });
  });

  it('closes on Escape and drops the pointer', async () => {
    const box = openSlashMenu();
    await waitFor(() => expect(box.getAttribute('aria-activedescendant')).toBeTruthy());

    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(highlighted()).toBeNull());
    expect(box.getAttribute('aria-activedescendant')).toBeNull();
    expect(box.value).toBe('/');
  });
});

describe('Composer on an email conversation', () => {
  const customer = { name: 'Pieter Visser', email: 'pieter@example.com' };

  function renderEmail(email: Partial<ComposerEmail>, extra: { initialTab?: 'reply' | 'note' } = {}) {
    const onSend = vi.fn();
    const onClose = vi.fn();
    const onForward = vi.fn(async () => undefined);
    render(
      <Composer
        conversationId="dconv_1"
        savedReplyVariables={{}}
        onSend={onSend}
        onClose={onClose}
        initialTab={extra.initialTab}
        email={{ customer, replyAllCc: [], initialMode: 'reply', onForward, ...email }}
      />,
    );
    const box = screen.getByTestId('desk-inbox-composer-textarea') as HTMLTextAreaElement;
    return { onSend, onClose, onForward, box };
  }

  it('sends a reply all to the customer with the others on Cc', () => {
    const { onSend, box } = renderEmail({ replyAllCc: ['finance@example.com'], initialMode: 'replyAll' });

    expect(screen.getByTestId('desk-email-reply-to')).toHaveTextContent('pieter@example.com');
    expect(screen.getByTestId('desk-email-cc-input-chips')).toHaveTextContent('finance@example.com');
    fireEvent.change(box, { target: { value: 'Refunded.' } });
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));

    expect(onSend).toHaveBeenCalledWith('message', 'Refunded.', undefined, { cc: ['finance@example.com'] });
  });

  it('adds a Cc to a reply with the Cc button', () => {
    const { onSend, box } = renderEmail({ replyAllCc: ['finance@example.com'] });

    // A plain reply leaves reply all's Cc out.
    expect(screen.queryByTestId('desk-email-cc-input')).toBeNull();
    fireEvent.click(screen.getByTestId('desk-email-cc-toggle'));
    fireEvent.change(screen.getByTestId('desk-email-cc-input'), { target: { value: 'anna@example.com' } });
    fireEvent.change(box, { target: { value: 'Hi' } });
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));

    expect(onSend).toHaveBeenCalledWith('message', 'Hi', undefined, { cc: ['anna@example.com'] });
  });

  it('sends nothing while a Cc is not an address', () => {
    const { onSend, box } = renderEmail({});

    fireEvent.click(screen.getByTestId('desk-email-cc-toggle'));
    fireEvent.change(screen.getByTestId('desk-email-cc-input'), { target: { value: 'anna' } });
    fireEvent.change(box, { target: { value: 'Hi' } });
    box.focus();
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));

    expect(onSend).not.toHaveBeenCalled();
    // The caret goes to the address to fix.
    expect(screen.getByTestId('desk-email-cc-input')).toHaveFocus();
  });

  it('forwards to whoever is in To, and says so when nobody is', async () => {
    const { onForward, onClose, box } = renderEmail({ initialMode: 'forward' });

    expect(screen.getByTestId('desk-inbox-composer-send')).toHaveAccessibleName('Forward');
    box.focus();
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));
    expect(screen.getByRole('alert')).toHaveTextContent('Add at least one recipient');
    expect(screen.getByTestId('desk-email-to-input')).toHaveFocus();
    expect(onForward).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('desk-email-to-input'), { target: { value: 'billing@example.com' } });
    fireEvent.change(box, { target: { value: 'Can you check this?' } });
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onForward).toHaveBeenCalledWith({
      to: ['billing@example.com'],
      cc: [],
      body: 'Can you check this?',
      attachments: undefined,
    });
  });

  it('keeps an internal note to the team: no recipients, no Cc', () => {
    const { onSend, box } = renderEmail({ replyAllCc: ['finance@example.com'], initialMode: 'replyAll' }, { initialTab: 'note' });

    expect(screen.queryByTestId('desk-email-recipients')).toBeNull();
    fireEvent.change(box, { target: { value: 'Checked with finance' } });
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));

    expect(onSend).toHaveBeenCalledWith('note', 'Checked with finance', undefined, undefined);
  });
});

describe('Composer @-mentions in an internal note', () => {
  function openNote(initialTab: 'reply' | 'note' = 'note') {
    const onSend = vi.fn();
    render(<Composer conversationId="dconv_1" savedReplyVariables={{}} onSend={onSend} initialTab={initialTab} />);
    const box = screen.getByTestId('desk-inbox-composer-textarea') as HTMLTextAreaElement;
    const type = (value: string) => fireEvent.change(box, { target: { value, selectionStart: value.length } });
    return { onSend, box, type };
  }

  const names = () => Array.from(document.querySelectorAll('[cmdk-item]'), (item) => item.textContent);

  it('offers active teammates, not yourself, and narrows as you type', async () => {
    const { type } = openNote();
    type('ask @');
    await waitFor(() => expect(names()).toHaveLength(2));
    type('ask @jan');
    await waitFor(() => expect(names()).toEqual([expect.stringContaining('Jane Doe')]));
  });

  it('puts the picked name in the note and sends who to notify', async () => {
    const { onSend, box, type } = openNote();
    type('ask @jo');
    await waitFor(() => expect(highlighted()).toHaveTextContent('John Poe'));
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('ask @John Poe ');
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));
    expect(onSend).toHaveBeenCalledWith('note', 'ask @John Poe', undefined, { mentions: ['u_john'] });
  });

  it('notifies nobody once the name is deleted again', async () => {
    const { onSend, box, type } = openNote();
    type('@ja');
    await waitFor(() => expect(highlighted()).toHaveTextContent('Jane Doe'));
    fireEvent.keyDown(box, { key: 'Tab' });
    type('never mind');
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));
    expect(onSend).toHaveBeenCalledWith('note', 'never mind', undefined, undefined);
  });

  it('closes on Escape, and Enter then sends the note as typed', async () => {
    const { onSend, box, type } = openNote();
    type('@ja');
    await waitFor(() => expect(highlighted()).toHaveTextContent('Jane Doe'));
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(highlighted()).toBeNull());
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('note', '@ja', undefined, undefined);
  });

  it('offers nobody in a reply to the customer', () => {
    const { type } = openNote('reply');
    type('hello @ja');
    expect(names()).toEqual([]);
  });
});

describe('Composer drafts', () => {
  const customer = { name: 'Pieter Visser', email: 'pieter@example.com' };

  /** The box as the pane renders it: one per ticket; `null` is no box (another screen, a closed email box). */
  function openTickets() {
    const onSend = vi.fn();
    const ui = (id: string | null, tab: 'reply' | 'note' = 'reply', email?: Partial<ComposerEmail>) =>
      id && (
        <Composer
          key={id}
          conversationId={id}
          savedReplyVariables={{}}
          onSend={onSend}
          initialTab={tab}
          email={email && { customer, replyAllCc: [], initialMode: 'reply', onForward: vi.fn(async () => undefined), ...email }}
        />
      );
    const view = render(ui('dconv_freya'));
    return {
      onSend,
      show: (...args: Parameters<typeof ui>) => view.rerender(ui(...args)),
      box: () => screen.getByTestId('desk-inbox-composer-textarea') as HTMLTextAreaElement,
      write: (value: string) =>
        fireEvent.change(screen.getByTestId('desk-inbox-composer-textarea'), { target: { value, selectionStart: value.length } }),
    };
  }

  it('keeps what was written when another ticket is opened', () => {
    const { show, box, write } = openTickets();
    write('Hi Freya');
    show('dconv_sophie');
    expect(box().value).toBe('');
    write('Hi Sophie');
    show(null);
    show('dconv_freya');
    expect(box().value).toBe('Hi Freya');
  });

  it('puts a slow saved reply in the ticket it was picked for, never in the one now open', async () => {
    let release = () => {};
    saved.gate = new Promise((resolve) => {
      release = resolve;
    });
    const { show, box, write } = openTickets();
    write('/');
    await waitFor(() => expect(highlighted()).toHaveTextContent('Greeting'));
    fireEvent.keyDown(box(), { key: 'Enter' });
    show('dconv_sophie');
    await act(async () => release());
    saved.gate = undefined;

    expect(box().value).toBe('');
    show('dconv_freya');
    expect(box().value).toBe('Hi there');
  });

  it('puts a slow translation in the ticket it was asked for', () => {
    const { show, box } = openTickets();
    const done = translated.done!;
    show('dconv_sophie');
    act(() => done('Hallo Freya'));
    expect(box().value).toBe('');
    show('dconv_freya');
    expect(box().value).toBe('Hallo Freya');
  });

  it('attaches a slow upload to the ticket it was added to', async () => {
    let finish = (_: unknown) => {};
    upload.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const { onSend, show, box, write } = openTickets();
    const attachment = { name: 'invoice.pdf', url: 'u', contentType: 'application/pdf', filesize: 10 };
    fireEvent.paste(box(), { clipboardData: { files: [new File(['x'], 'invoice.pdf')] } });
    show('dconv_sophie');
    await act(async () => finish(attachment));
    expect(screen.queryByText('invoice.pdf')).toBeNull();
    show('dconv_freya');
    expect(screen.getByText('invoice.pdf')).toBeTruthy();
    write('Here it is');
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));
    expect(onSend).toHaveBeenCalledWith('message', 'Here it is', [attachment], undefined);
  });

  it('is empty again once it is sent', () => {
    const { show, box, write } = openTickets();
    write('Hi Freya');
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));
    show('dconv_sophie');
    show('dconv_freya');
    expect(box().value).toBe('');
  });

  it('takes the text along when the open box becomes a note, and comes back as that note', () => {
    const { onSend, show, box, write } = openTickets();
    write('call him first');
    fireEvent.click(screen.getByTestId('desk-inbox-composer-note'));
    expect(box().value).toBe('call him first');
    show('dconv_sophie');
    show('dconv_freya');
    expect(screen.getByTestId('desk-inbox-composer-note')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));
    expect(onSend).toHaveBeenCalledWith('note', 'call him first', undefined, undefined);
  });

  it('still notifies a teammate named before another ticket was opened', async () => {
    const { onSend, show, box, write } = openTickets();
    show('dconv_note', 'note');
    write('ask @jo');
    await waitFor(() => expect(highlighted()).toHaveTextContent('John Poe'));
    fireEvent.keyDown(box(), { key: 'Enter' });
    show('dconv_sophie');
    show('dconv_note', 'note');
    fireEvent.click(screen.getByTestId('desk-inbox-composer-send'));
    expect(onSend).toHaveBeenCalledWith('note', 'ask @John Poe', undefined, { mentions: ['u_john'] });
  });

  it('keeps a Cc that was added to an email reply', () => {
    const { show } = openTickets();
    show('dconv_mail', 'reply', {});
    fireEvent.click(screen.getByTestId('desk-email-cc-toggle'));
    fireEvent.change(screen.getByTestId('desk-email-cc-input'), { target: { value: 'anna@example.com' } });
    show('dconv_sophie');
    show('dconv_mail', 'reply', {});
    expect(screen.getByTestId('desk-email-cc-input')).toHaveValue('anna@example.com');
  });
});
