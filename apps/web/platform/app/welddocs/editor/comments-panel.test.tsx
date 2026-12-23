import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { BODY, MetricsMeasurer, caretAt } from '@weldsuite/docs-engine';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { chat, ChatQueries, firstComment, ME, message, PEOPLE, resetChat } from '@/components/record-comments/__tests__/fake-chat';
import { CommentsPanel, SuggestionsPanel } from './comments-panel';
import { DocController } from './model/doc-controller';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/api/domains/weldchat-entity', async () => (await import('@/components/record-comments/__tests__/fake-chat')).chatApi());
vi.mock('@/hooks/weldchat/use-weldchat-room', async () => (await import('@/components/record-comments/__tests__/fake-chat')).chatRoom());
vi.mock('@/hooks/weldchat/use-weldchat-messages-realtime', async () => (await import('@/components/record-comments/__tests__/fake-chat')).chatRealtime());
vi.mock('@/components/member-avatar', async () => (await import('@/components/record-comments/__tests__/fake-chat')).avatars());

beforeEach(() => {
  vi.clearAllMocks();
  resetChat();
});

function controller() {
  const ctl = new DocController(null, { measurer: new MetricsMeasurer(), reviewer: ME });
  ctl.commentsAvailable = true;
  ctl.type('Hello world, and more');
  return ctl;
}

/** Selects "world" and starts a comment on it. */
function draftOnWorld(ctl: DocController) {
  ctl.setSelection({ story: BODY, anchor: 6, head: 11 });
  ctl.startComment();
}

function show(ctl: DocController, suggestionsOnly = false) {
  render(
    <I18nProvider initialLanguage="en">
      <ChatQueries>
        {suggestionsOnly ? <SuggestionsPanel controller={ctl} /> : <CommentsPanel controller={ctl} docId="doc_1" people={PEOPLE} />}
      </ChatQueries>
    </I18nProvider>,
  );
  const cards = () => [...document.querySelectorAll<HTMLElement>('[data-comment-card]')];
  return { user: userEvent.setup(), cards, card: (at = 0) => within(cards()[at]!) };
}

/** A document with a thread of mine on "world". */
async function withThread() {
  const ctl = controller();
  draftOnWorld(ctl);
  ctl.addComment('t_1');
  resetChat([firstComment('t_1', 'Which one?')]);
  const view = show(ctl);
  await screen.findByText('Which one?');
  return { ctl, ...view };
}

describe('the comments beside a document', () => {
  it('start with a selection, and keep the text when they cannot be sent', async () => {
    const ctl = controller();
    draftOnWorld(ctl);
    const { user, card } = show(ctl);
    expect(card().getByText('You')).toBeInTheDocument();
    chat.failing = true;
    await user.type(card().getByRole('textbox'), 'Which one?{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(card().getByRole('textbox')).toHaveValue('Which one?');
    chat.failing = false;
    await user.type(card().getByRole('textbox'), '{Enter}');
    await waitFor(() => expect(ctl.threads()).toHaveLength(1));
    expect(ctl.threads()[0]!.root.quote).toBe('world');
    expect(chat.messages[0]).toMatchObject({ content: 'Which one?', metadata: { anchor: { quote: 'world' } } });
  });

  it('are given up with the × of the card', async () => {
    const ctl = controller();
    draftOnWorld(ctl);
    const { user, card, cards } = show(ctl);
    await user.click(card().getByRole('button', { name: 'Cancel' }));
    expect(ctl.draft).toBeNull();
    expect(cards()).toHaveLength(0);
  });

  it('take a reply on the card that is picked', async () => {
    const { ctl, user, card } = await withThread();
    act(() => ctl.selectThread(null));
    act(() => ctl.setSelection(caretAt(BODY, 0)));
    expect(card().queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(card().getByText('Which one?'));
    await user.type(card().getByRole('textbox'), 'This one{Enter}');
    expect(await card().findByText('This one')).toBeInTheDocument();
    chat.failing = true;
    await user.type(card().getByRole('textbox'), 'Or not{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await user.clear(card().getByRole('textbox'));
    await user.keyboard('{Escape}');
    expect(card().queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('are let go of with a press elsewhere', async () => {
    const { ctl, cards } = await withThread();
    act(() => ctl.selectThread('t_1'));
    fireEvent.pointerDown(cards()[0]!);
    expect(ctl.pickedThread()).toBe('t_1');
    fireEvent.pointerDown(document.body);
    expect(ctl.pickedThread()).toBeNull();
  });

  it('are edited and deleted, and the discussion with its first', async () => {
    const { ctl, user, card } = await withThread();
    act(() => ctl.selectThread('t_1'));
    await user.type(card().getByRole('textbox'), 'This one{Enter}');
    await card().findByText('This one');
    const menu = async (at: number, item: string | RegExp) => {
      await user.click(card().getAllByRole('button', { name: 'Edit' })[at]!);
      await user.click(await screen.findByRole('menuitem', { name: item }));
    };
    await menu(0, 'Edit');
    await user.type(card().getAllByRole('textbox')[0]!, '!{Enter}');
    expect(await card().findByText('Which one?!')).toBeInTheDocument();
    chat.failing = true;
    await menu(1, 'Delete');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await menu(0, 'Edit');
    await user.type(card().getAllByRole('textbox')[0]!, '!{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    await user.type(card().getAllByRole('textbox')[0]!, '{Escape}');
    await menu(0, /delete/i);
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(3));
    expect(ctl.threads()).toHaveLength(1);
    chat.failing = false;
    await menu(0, /delete/i);
    await waitFor(() => expect(ctl.threads()).toHaveLength(0));
  });

  it('are resolved and reopened', async () => {
    const { ctl, user, card, cards } = await withThread();
    await user.click(card().getByRole('button', { name: 'Resolve' }));
    expect(cards()).toHaveLength(0);
    act(() => ctl.setShowResolved(true));
    await user.click(await screen.findByRole('button', { name: 'Re-open' }));
    expect(ctl.threads()[0]!.root.resolved).toBeFalsy();
  });

  it('say so when what was said is gone, or cannot be read', async () => {
    const { card } = await withThread();
    chat.messages = [];
    act(() => chat.room.onMessageDeleted!());
    await waitFor(() => expect(card().queryByText('Which one?')).not.toBeInTheDocument());
    chat.failing = true;
    act(() => chat.room.onGapDetected!());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });
});

describe('suggestions beside a document', () => {
  function suggested() {
    const ctl = controller();
    ctl.setEditMode('suggesting');
    ctl.setSelection(caretAt(BODY, 5));
    ctl.type(' big');
    ctl.setSelection({ story: BODY, anchor: 16, head: 25 });
    ctl.backspace();
    ctl.setEditMode('editing');
    return ctl;
  }

  it('say what they change, and are accepted or rejected', async () => {
    const ctl = suggested();
    const { user, cards, card } = show(ctl, true);
    expect(cards()).toHaveLength(2);
    expect(card(0).getByText(/big/)).toBeInTheDocument();
    expect(card(0).getByText('You')).toBeInTheDocument();
    await user.click(card(0).getByRole('button', { name: /accept/i }));
    await user.click(card(0).getByRole('button', { name: /reject/i }));
    expect(ctl.doc.body.text()).toContain('Hello big world, and more');
    expect(ctl.hasSuggestions).toBe(false);
  });

  it('have no buttons for a reader, and can be talked about in a shared document', async () => {
    const ctl = suggested();
    const id = ctl.threads()[0]!.root.id;
    resetChat([firstComment(id, 'Why?', { authorId: 'user_grace', authorName: 'Grace Hopper' }), message({ content: 'elsewhere' })]);
    ctl.setReadOnly(true);
    const { card } = show(ctl);
    expect(await card(0).findByText('Why?')).toBeInTheDocument();
    expect(card(0).queryByRole('button', { name: /accept/i })).not.toBeInTheDocument();
  });

  it('call a replacement what it is', () => {
    const ctl = controller();
    ctl.setEditMode('suggesting');
    ctl.setSelection({ story: BODY, anchor: 6, head: 11 });
    ctl.type('there');
    const { cards } = show(ctl, true);
    expect(cards().map((c) => c.textContent).join(' ')).toMatch(/world.*there/);
  });
});
