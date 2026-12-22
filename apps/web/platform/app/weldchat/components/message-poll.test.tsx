import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const vote = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'me' }) }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({ useVoteOnPoll: () => ({ mutate: vote }) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return {
    useI18n: () => ({
      t: en,
      format: (text: string, values: Record<string, unknown>) =>
        text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? '')),
    }),
  };
});

import { MessagePoll } from './message-poll';
import { PollCreateDialog } from './poll-create-dialog';

const members = new Map([['me', 'Gert'], ['zed', 'Zed']]);

function renderPoll(multiple: boolean, votes: [string[], string[]]) {
  const poll = {
    multiple,
    options: [
      { id: '1', text: 'Yes', description: 'Ship today', votes: votes[0] },
      { id: '2', text: 'No', votes: votes[1] },
    ],
  };
  render(<MessagePoll message={{ id: 'msg_1', metadata: { poll } }} channelId="ch_1" membersMap={members} />);
}

const clickedOptions = () => (vote.mock.calls[0]?.[0] as { optionIds: string[] }).optionIds;

afterEach(() => {
  cleanup();
  vote.mockReset();
});

describe('MessagePoll', () => {
  it('shows nothing on a message without a poll', () => {
    render(<MessagePoll message={{ id: 'msg_1', metadata: { replyTo: {} } }} channelId="ch_1" />);
    expect(screen.queryByTestId('chat-poll')).toBeNull();
  });

  it('shows who chose what and which option is yours', () => {
    renderPoll(false, [['me', 'zed'], []]);
    const yes = screen.getByRole('button', { name: /Yes/ });
    expect(yes.getAttribute('aria-pressed')).toBe('true');
    expect(yes.textContent).toContain('Ship today');
    expect(yes.textContent).toContain('Gert, Zed');
    expect(screen.getByRole('button', { name: /No/ }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('chat-poll').textContent).toContain('2 people voted');
  });

  it('moves your vote in a poll that takes one answer', () => {
    renderPoll(false, [['me'], []]);
    fireEvent.click(screen.getByRole('button', { name: /No/ }));
    expect(clickedOptions()).toEqual(['2']);
  });

  it('adds to your vote in a poll that takes several', () => {
    renderPoll(true, [['me'], []]);
    fireEvent.click(screen.getByRole('button', { name: /No/ }));
    expect(clickedOptions()).toEqual(['1', '2']);
  });

  it('takes your vote back on a second click', () => {
    renderPoll(false, [['me'], ['zed']]);
    fireEvent.click(screen.getByRole('button', { name: /Yes/ }));
    expect(clickedOptions()).toEqual([]);
  });
});

describe('PollCreateDialog', () => {
  it('posts the question with its trimmed options', () => {
    const onCreate = vi.fn();
    const onOpenChange = vi.fn();
    render(<PollCreateDialog open onOpenChange={onOpenChange} onCreate={onCreate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Ship it?' } });
    ['Yes ', 'No', 'Later'].forEach((text, index) =>
      fireEvent.change(screen.getByLabelText(`Option ${index + 1}`), { target: { value: text } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove option 2' }));
    fireEvent.click(screen.getByLabelText('People can choose several options'));
    fireEvent.click(screen.getByRole('button', { name: 'Post poll' }));
    expect(onCreate).toHaveBeenCalledWith({
      question: 'Ship it?',
      options: [{ text: 'Yes' }, { text: 'Later' }],
      multiple: true,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('does not post without two options', () => {
    const onCreate = vi.fn();
    render(<PollCreateDialog open onOpenChange={vi.fn()} onCreate={onCreate} />);
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Ship it?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post poll' }));
    expect(onCreate).not.toHaveBeenCalled();
  });
});
