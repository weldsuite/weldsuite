import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { chat, ChatQueries, firstComment, ME, message, PEOPLE, resetChat } from './__tests__/fake-chat';
import { CommentCard, CommentMessage, DraftCommentCard, type CommentMessageLabels } from './comment-card';
import { CommentAuthorAvatar, CommentBody, CommentComposer, initials } from './comment-parts';
import { useRecordComments, useRecordCommentsChannel, useRecordCommentThreads } from './use-record-comments';

vi.mock('@/lib/api/domains/weldchat-entity', async () => (await import('./__tests__/fake-chat')).chatApi());
vi.mock('@/hooks/weldchat/use-weldchat-room', async () => (await import('./__tests__/fake-chat')).chatRoom());
vi.mock('@/hooks/weldchat/use-weldchat-messages-realtime', async () => (await import('./__tests__/fake-chat')).chatRealtime());
vi.mock('@/components/member-avatar', async () => (await import('./__tests__/fake-chat')).avatars());

const English = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;
const labels = { placeholder: 'Comment', submit: 'Post', cancel: 'Cancel', noMatch: 'No one found' };
const messageLabels: CommentMessageLabels = {
  you: 'You',
  someone: 'Someone',
  edited: 'edited',
  edit: 'Edit',
  delete: 'Delete',
  deleteThread: 'Delete thread',
  composer: { ...labels, submit: 'Save' },
};

beforeEach(() => resetChat());

describe('the comment box', () => {
  function box(props: Partial<Parameters<typeof CommentComposer>[0]> = {}) {
    const onSubmit = vi.fn(async (_body: string): Promise<unknown> => undefined);
    const onCancel = vi.fn();
    render(<CommentComposer people={PEOPLE} labels={labels} onSubmit={onSubmit} onCancel={onCancel} {...props} />, { wrapper: English });
    return { onSubmit, onCancel, user: userEvent.setup(), field: screen.getByRole<HTMLTextAreaElement>('textbox') };
  }

  it('posts with Enter, starts a line with Shift+Enter and is empty after', async () => {
    const { onSubmit, user, field } = box();
    await user.type(field, 'One{Shift>}{Enter}{/Shift}two{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('One\ntwo');
    expect(field).toHaveValue('');
    await user.type(field, '   {Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('posts with its button, and keeps the text when that fails', async () => {
    const onSubmit = vi.fn(async () => {
      throw new Error('offline');
    });
    const { user, field } = box({ onSubmit });
    await user.type(field, 'Hello');
    await user.click(screen.getByRole('button', { name: 'Post' }));
    expect(onSubmit).toHaveBeenCalled();
    expect(field).toHaveValue('Hello');
    expect(field).toBeEnabled();
  });

  it('offers people after an @, by name, and puts the pick at the caret', async () => {
    const { user, field, onSubmit } = box();
    await user.type(field, 'Ask @gra');
    expect(screen.queryByRole('button', { name: 'Ada Lovelace' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Grace Hopper' }));
    expect(field).toHaveValue('Ask @[Grace Hopper](user_grace) ');
    await user.type(field, '@zzz');
    expect(screen.getByText('No one found')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText('No one found')).not.toBeInTheDocument();
    await user.clear(field);
    await user.type(field, '@ada{Enter}');
    expect(field).toHaveValue('@[Ada Lovelace](user_me) ');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('starts a mention with the @ button, after a space', async () => {
    const { user, field } = box();
    await user.click(screen.getByRole('button', { name: /mention/i }));
    expect(field).toHaveValue('@');
    expect(screen.getByRole('button', { name: 'Grace Hopper' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.clear(field);
    await user.type(field, 'Hi');
    await user.click(screen.getByRole('button', { name: /mention/i }));
    expect(field).toHaveValue('Hi @');
    expect(field).toHaveFocus();
  });

  it('cancels with Escape or its ×; a reply box only while it is empty', async () => {
    const { user, field, onCancel } = box();
    await user.type(field, 'x{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('keeps what is typed in a reply box on Escape, and takes a click on its frame', async () => {
    const { user, field, onCancel } = box({ keepTextOnEscape: true, cancelButton: false });
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    fireEvent.click(field.parentElement!);
    expect(field).toHaveFocus();
    await user.type(field, 'x{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
    await user.clear(field);
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('has no @ with nobody to mention', () => {
    box({ people: [] });
    expect(screen.queryByRole('button', { name: /mention/i })).not.toBeInTheDocument();
  });
});

describe('the cards', () => {
  it('are picked with a click or Enter and let go of with Escape', async () => {
    const onPick = vi.fn();
    const onLetGo = vi.fn();
    const { container, rerender } = render(
      <CommentCard onPick={onPick} onLetGo={onLetGo}>
        <input aria-label="inside" />
      </CommentCard>,
    );
    const card = container.firstElementChild!;
    fireEvent.click(card);
    fireEvent.keyDown(card, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByLabelText('inside'), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByLabelText('inside'), { key: 'Escape' });
    expect(onLetGo).toHaveBeenCalledTimes(1);
    rerender(
      <CommentCard active resolved>
        <div role="menu">
          <button type="button">in a menu</button>
        </div>
      </CommentCard>,
    );
    expect(container.firstElementChild!.className).toContain('ring-2');
    fireEvent.keyDown(screen.getByText('in a menu'), { key: 'Escape' });
    expect(onLetGo).toHaveBeenCalledTimes(1);
  });

  it('show who writes a new comment, with a way out', async () => {
    const onCancel = vi.fn();
    render(
      <DraftCommentCard me={ME} youLabel="You" cancelLabel="Cancel" onCancel={onCancel}>
        box
      </DraftCommentCard>,
    );
    expect(screen.getByText('You')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('show a message of someone else with its author, time and mentions', () => {
    const names = new Map(PEOPLE.map((p) => [p.id, p.name]));
    const theirs = message({ authorId: 'user_grace', authorName: '', content: 'Hi <@user_me> and <@user_x:Bob>', isEdited: true, createdAt: '2024-03-02T10:00:00Z' });
    render(<CommentMessage message={theirs} people={PEOPLE} names={names} labels={messageLabels} mine={false} canEdit={false} first={false} onEdit={vi.fn()} />, { wrapper: English });
    expect(screen.getByText('Someone')).toBeInTheDocument();
    expect(screen.getByText('edited')).toBeInTheDocument();
    expect(screen.getByText('@Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('@Bob')).toBeInTheDocument();
    expect(screen.getByText(/2024/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('let you edit and delete your own message', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn(async () => undefined);
    const onDelete = vi.fn();
    const mine = message({ content: 'Hi <@user_grace:Grace Hopper>', createdAt: new Date().toISOString() });
    render(<CommentMessage message={mine} people={PEOPLE} names={new Map()} labels={messageLabels} mine canEdit first onDelete={onDelete} onEdit={onEdit} />, { wrapper: English });
    expect(screen.getByText('You')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete thread' }));
    expect(onDelete).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const field = screen.getByRole('textbox');
    expect(field).toHaveValue('Hi @[Grace Hopper](user_grace)');
    await user.type(field, '{Escape}');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    await user.type(screen.getByRole('textbox'), '!{Enter}');
    expect(onEdit).toHaveBeenCalledWith('Hi @[Grace Hopper](user_grace)!');
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
  });

  it('show no time when a message has none that reads', () => {
    render(<CommentMessage message={message({ content: 'Hi', createdAt: 'nothing' })} people={[]} names={new Map()} labels={messageLabels} mine canEdit={false} first onEdit={vi.fn()} />, { wrapper: English });
    expect(screen.queryByText(/\d:\d\d/)).not.toBeInTheDocument();
  });

  it('name people by their initials', () => {
    expect([initials('Ada Lovelace King'), initials('grace'), initials(' ')]).toEqual(['AL', 'G', '?']);
    const { container } = render(<CommentAuthorAvatar message={{ authorId: 'u', authorName: 'Ada', authorAvatar: null }} />);
    expect(container.querySelector('[data-avatar="Ada"]')).not.toBeNull();
    render(<CommentBody content="plain" />);
    expect(screen.getByText('plain')).toBeInTheDocument();
  });
});

describe('the comments of a file', () => {
  const read = (ids: string[] = []) => renderHook(({ anchors }) => ({ live: useRecordComments('sheet', 'sht_1', anchors), channel: useRecordCommentsChannel('sheet', 'sht_1'), list: useRecordCommentThreads('sheet', 'sht_1') }), {
    wrapper: ChatQueries,
    initialProps: { anchors: ids },
  });

  it('are threads: a first comment with its replies, oldest first', async () => {
    const first = firstComment('cm_1', 'Is this right?');
    const reply = message({ parentId: first.id, content: 'Yes' });
    const stray = message({ content: 'a message without a place' });
    const again = firstComment('cm_1', 'Started twice');
    resetChat([again, reply, stray, first]);
    const { result } = read(['cm_1']);
    await waitFor(() => expect(result.current.live.threads.size).toBe(1));
    expect(result.current.live.threads.get('cm_1')!.messages.map((m) => m.content)).toEqual(['Is this right?', 'Yes', 'Started twice']);
    expect(result.current.list.get('cm_1')!.messages).toHaveLength(3);
    expect(result.current.channel).toBe('chn_1');
  });

  it('are started, answered, edited and deleted', async () => {
    const { result } = read();
    await waitFor(() => expect(result.current.live.isLoading).toBe(false));
    expect(result.current.channel).toBeNull();
    const anchor = { id: 'cm_2', label: 'Sheet1!B2' };
    await act(() => result.current.live.reply(anchor, 'Look @[Grace Hopper](user_grace)'));
    await waitFor(() => expect(result.current.live.threads.get('cm_2')?.messages).toHaveLength(1));
    expect(chat.messages[0]).toMatchObject({ content: 'Look <@user_grace:Grace Hopper>', mentions: ['user_grace'], metadata: { anchor } });
    await act(() => result.current.live.reply(anchor, 'And this'));
    await waitFor(() => expect(result.current.live.threads.get('cm_2')?.messages).toHaveLength(2));
    expect(chat.messages[1]!.parentId).toBe(chat.messages[0]!.id);
    await act(() => result.current.live.edit(chat.messages[1]!.id, 'And that'));
    await waitFor(() => expect(result.current.live.threads.get('cm_2')?.messages[1]?.content).toBe('And that'));
    await act(() => result.current.live.remove(chat.messages.map((m) => m.id)));
    await waitFor(() => expect(result.current.live.threads.size).toBe(0));
  });

  it('are read again when someone else writes, and when a thread shows up that they do not have', async () => {
    const { result, rerender } = read(['cm_3']);
    await waitFor(() => expect(result.current.live.isLoading).toBe(false));
    chat.messages = [firstComment('cm_4', 'New')];
    rerender({ anchors: ['cm_3', 'cm_4'] });
    await waitFor(() => expect(result.current.live.threads.has('cm_4')).toBe(true));
    for (const event of ['onMessageCreated', 'onMessageUpdated', 'onMessageDeleted', 'onGapDetected']) {
      chat.messages = [...chat.messages, firstComment(`cm_${event}`, 'Live')];
      act(() => chat.room[event]!());
      await waitFor(() => expect(result.current.live.threads.has(`cm_${event}`)).toBe(true));
    }
  });
});
