import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { chat, ChatQueries, firstComment, ME, message, PEOPLE, resetChat } from '@/components/record-comments/__tests__/fake-chat';
import { fillIn, GRID, installCanvas, newController, renderEditor } from '../__tests__/harness';
import { CommentCards } from './comment-cards';
import { CommentsMenu } from './comments-menu';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/api/domains/weldchat-entity', async () => (await import('@/components/record-comments/__tests__/fake-chat')).chatApi());
vi.mock('@/hooks/weldchat/use-weldchat-room', async () => (await import('@/components/record-comments/__tests__/fake-chat')).chatRoom());
vi.mock('@/hooks/weldchat/use-weldchat-messages-realtime', async () => (await import('@/components/record-comments/__tests__/fake-chat')).chatRealtime());
vi.mock('@/components/member-avatar', async () => (await import('@/components/record-comments/__tests__/fake-chat')).avatars());

beforeAll(installCanvas);
beforeEach(() => {
  vi.clearAllMocks();
  resetChat();
});

/** A sheet with a thread of mine on B2 and one Grace resolved on A3. */
async function open() {
  const ctl = newController();
  fillIn(ctl, [['Item', 'Price'], ['Desk', '250'], ['Chair', '120']]);
  const sheetId = ctl.activeSheetId;
  ctl.commitComments({
    type: 'patchComments',
    sheetId,
    set: [
      { id: 'cm_mine', authorId: ME.id, createdAt: 1, cell: { row: 1, col: 1 } },
      { id: 'cm_done', authorId: 'user_grace', createdAt: 2, cell: { row: 2, col: 0 }, resolved: true },
      { id: 'cm_gone', authorId: 'user_grace', createdAt: 3 },
    ],
  } as never);
  const first = firstComment('cm_mine', 'Is this right?');
  resetChat([first, firstComment('cm_done', 'Fixed', { authorId: 'user_grace', authorName: 'Grace Hopper' })]);
  const cards = (
    <ChatQueries>
      <CommentCards controller={ctl} sheetId="sht_1" people={PEOPLE} />
      <CommentsMenu controller={ctl} sheetId="sht_1" people={PEOPLE} />
    </ChatQueries>
  );
  const g = renderEditor(ctl, { comments: cards });
  const card = () => document.querySelector<HTMLElement>('[data-comment-card]')!;
  await waitFor(() => expect(chat.room.onMessageCreated).toBeDefined());
  return {
    ...g,
    first,
    card,
    user: userEvent.setup(),
    ofB2: async () => {
      g.select(1, 1);
      await within(card()).findByText('Is this right?');
      return within(card());
    },
    threads: () => ctl.sheet.comments.map((c) => c.id),
  };
}

describe('the comment card of a cell', () => {
  it('floats beside the cell with what was said in it', async () => {
    const { ofB2, card, cell } = await open();
    const box = await ofB2();
    expect(box.getByText('Sheet1!B2')).toBeInTheDocument();
    expect(card()).not.toHaveAttribute('hidden');
    const b2 = cell(1, 1);
    expect(card().style.left).toBe(`${b2.x + b2.w + 8}px`);
  });

  it('goes left of a cell at the right edge, and hides with a cell scrolled away', async () => {
    const { ctl, change, select, card, cell, scrollTo } = await open();
    change(() => ctl.commitComments({ type: 'patchComments', sheetId: ctl.activeSheetId, set: [{ id: 'cm_right', authorId: ME.id, createdAt: 4, cell: { row: 1, col: 7 } }] } as never));
    select(1, 7);
    const h2 = cell(1, 7);
    expect(h2.x + h2.w + 300).toBeGreaterThan(GRID.width);
    expect(card().style.left).toBe(`${h2.x - 308}px`);
    scrollTo(0, 2000);
    expect(card()).toHaveAttribute('hidden');
  });

  it('takes a reply, and says when it could not be sent', async () => {
    const { ofB2, user } = await open();
    const box = await ofB2();
    const field = box.getByRole('textbox');
    await user.type(field, 'Yes{Enter}');
    expect(await box.findByText('Yes')).toBeInTheDocument();
    chat.failing = true;
    await user.type(field, 'Again{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not be saved/)));
    expect(field).toHaveValue('Again');
  });

  it('edits and deletes a message, and the whole thread with its first', async () => {
    const { ofB2, user, threads } = await open();
    const box = await ofB2();
    await user.type(box.getByRole('textbox'), 'Yes{Enter}');
    await box.findByText('Yes');
    const menu = async (at: number, item: string) => {
      await user.click(box.getAllByRole('button', { name: 'Edit' })[at]!);
      await user.click(await screen.findByRole('menuitem', { name: item }));
    };
    await menu(0, 'Edit');
    await user.type(box.getAllByRole('textbox')[0]!, '?{Enter}');
    expect(await box.findByText('Is this right??')).toBeInTheDocument();
    chat.failing = true;
    await menu(1, 'Delete');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await menu(0, 'Edit');
    await user.type(box.getAllByRole('textbox')[0]!, '?{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    await user.click(box.getAllByRole('textbox')[0]!);
    await user.keyboard('{Escape}');
    await menu(0, 'Delete thread');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(3));
    expect(threads()).toContain('cm_mine');
    chat.failing = false;
    await menu(1, 'Delete');
    await waitFor(() => expect(box.queryByText('Yes')).not.toBeInTheDocument());
    await menu(0, 'Delete thread');
    await waitFor(() => expect(threads()).not.toContain('cm_mine'));
  });

  it('keeps a thread someone else wrote in', async () => {
    const { ofB2, user, first } = await open();
    const box = await ofB2();
    chat.messages = [...chat.messages, message({ parentId: first.id, content: 'No', authorId: 'user_grace', authorName: 'Grace Hopper' })];
    act(() => chat.room.onMessageCreated!());
    await box.findByText('No');
    await user.click(box.getByRole('button', { name: 'Edit' }));
    await screen.findByRole('menuitem', { name: 'Edit' });
    expect(screen.queryByRole('menuitem', { name: 'Delete thread' })).not.toBeInTheDocument();
  });

  it('is resolved, which puts it away, and reopened from its cell', async () => {
    const { ofB2, user, ctl, select, card } = await open();
    const box = await ofB2();
    await user.click(box.getByRole('button', { name: 'Resolve' }));
    expect(ctl.sheet.comments.find((c) => c.id === 'cm_mine')!.resolved).toBe(true);
    expect(card().textContent).not.toContain('Is this right?');
    select(0, 0);
    select(1, 1);
    await user.click(await within(card()).findByRole('button', { name: 'Reopen' }));
    expect(ctl.sheet.comments.find((c) => c.id === 'cm_mine')!.resolved).toBeUndefined();
  });

  it('is let go of with Escape or a press elsewhere, and picked again in the grid', async () => {
    const { ofB2, user, card, press, release, middle, editor } = await open();
    const box = await ofB2();
    await user.click(box.getByRole('textbox'));
    await user.keyboard('{Escape}');
    expect(card().textContent).not.toContain('Is this right?');
    await waitFor(() => expect(editor()).toHaveFocus());
    press(middle(1, 1));
    release(middle(1, 1));
    expect(card().textContent).toContain('Is this right?');
    fireEvent.pointerDown(card());
    expect(card().textContent).toContain('Is this right?');
    fireEvent.pointerDown(document.body);
    expect(card().textContent).not.toContain('Is this right?');
  });

  it('puts the caret in the reply box when a comment is asked for on it', async () => {
    const { ofB2, ctl, change } = await open();
    const box = await ofB2();
    change(() => ctl.startComment());
    await waitFor(() => expect(box.getByRole('textbox')).toHaveFocus());
  });

  it('says so when what was said is gone, or could not be read', async () => {
    const { ctl, change, select, card } = await open();
    change(() => ctl.commitComments({ type: 'patchComments', sheetId: ctl.activeSheetId, set: [{ id: 'cm_empty', authorId: ME.id, createdAt: 4, cell: { row: 0, col: 0 } }] } as never));
    select(1, 0);
    select(0, 0);
    expect(await within(card()).findByText('What was said here has been deleted.')).toBeInTheDocument();
    chat.failing = true;
    act(() => chat.room.onGapDetected!());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The comments could not be loaded.'));
  });
});

describe('a new comment', () => {
  it('is written beside its cell and starts a thread there', async () => {
    const { ctl, change, select, card, user, threads } = await open();
    select(0, 1);
    change(() => ctl.startComment());
    const box = within(card());
    expect(box.getByText('You')).toBeInTheDocument();
    chat.failing = true;
    await user.type(box.getByRole('textbox'), 'New{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(threads()).toHaveLength(3);
    chat.failing = false;
    await user.type(box.getByRole('textbox'), '{Enter}');
    await waitFor(() => expect(threads()).toHaveLength(4));
    expect(chat.messages.at(-1)).toMatchObject({ content: 'New', metadata: { anchor: { label: 'Sheet1!B1' } } });
    expect(ctl.commentDraft).toBeNull();
  });

  it('is given up with its ×', async () => {
    const { ctl, change, select, card, user, editor } = await open();
    select(0, 1);
    change(() => ctl.startComment());
    await user.click(within(card()).getByRole('button', { name: 'Cancel' }));
    expect(ctl.commentDraft).toBeNull();
    expect(editor()).toHaveFocus();
  });
});

describe('the comments menu', () => {
  it('lists the threads, open ones first, and goes to the one picked', async () => {
    const { user, ctl, select } = await open();
    select(5, 5);
    await user.click(screen.getByRole('button', { name: 'Comments', hidden: true }));
    const items = await screen.findAllByRole('menuitem');
    expect(items[0]).toHaveTextContent('YouSheet1!B2Is this right?');
    expect(items.map((i) => i.textContent)).toEqual([
      'YouSheet1!B2Is this right?',
      expect.stringContaining('Cell deleted'),
      expect.stringContaining('Grace HopperSheet1!A3Fixed'),
    ]);
    expect(items[1]).toHaveAttribute('aria-disabled', 'true');
    await user.click(items[2]!);
    expect(ctl.selection.active).toEqual({ row: 2, col: 0 });
  });

  it('says how to comment when there are none', async () => {
    const { user, ctl, change } = await open();
    change(() => ctl.commitComments({ type: 'patchComments', sheetId: ctl.activeSheetId, remove: ['cm_mine', 'cm_done', 'cm_gone'] }));
    await user.click(screen.getByRole('button', { name: 'Comments', hidden: true }));
    expect(await screen.findByText(/^No comments yet/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText(/^No comments yet/)).not.toBeInTheDocument();
  });
});
