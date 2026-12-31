/** A passed-on question in WeldChat: answering it, and what both people see. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { KnowQuestion } from '@weldsuite/app-api-client/schemas/know-assistant';
import { newPage, question } from '@/app/weldknow/test/fixtures';

const env = vi.hoisted(() => ({ denied: new Set<string>(), user: 'u1', api: { question: vi.fn(), answer: vi.fn() } }));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => !env.denied.has(permission) }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: env.user } }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ knowAssistant: env.api }), useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => {
  const members = [{ userId: 'u2', name: 'Mira' }];
  return { useAskableMembers: () => members };
});
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({ knowledgeKeys: { all: ['knowledge'] } }));
vi.mock('@/components/weldagent/chat/chat-message', () => ({ AssistantMessage: ({ content }: { content: string }) => <div>{content}</div> }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import { MessageKnowQuestion, knowQuestionOf } from './message-know-question';

const gap = (over: Partial<KnowQuestion> = {}) => question({ kind: 'gap', text: 'How do we oil oak?', edits: [], sources: [], askedBy: 'u2', ...over });
const show = (data: KnowQuestion) => {
  env.api.question.mockResolvedValue({ data });
  renderWithProviders(<MessageKnowQuestion message={{ id: 'm1', metadata: { knowQuestion: data.id } }} />);
  return userEvent.setup();
};

beforeEach(() => {
  env.denied = new Set();
  env.user = 'u1';
  env.api.question.mockReset();
  env.api.answer.mockReset();
});

describe('knowQuestionOf', () => {
  it('finds the question only where there is one', () => {
    expect([{}, { metadata: null }, { metadata: { knowQuestion: 3 } }, { metadata: { knowQuestion: 'q1' } }].map((message) => knowQuestionOf({ id: 'm', ...message }))).toEqual([null, null, null, 'q1']);
  });
});

describe('MessageKnowQuestion', () => {
  it('turns their words into a page they read before it is kept', async () => {
    env.api.answer.mockResolvedValueOnce({ data: gap({ page: newPage }) });
    const user = show(gap());
    expect(await screen.findByText('Mira wants to know')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox'), 'Twice{Enter}');
    expect(await screen.findByText('Twice, a day apart.')).toBeInTheDocument();
    expect(env.api.answer).toHaveBeenCalledWith('q1', { how: 'words', text: 'Twice', locale: 'en' });
    env.api.answer.mockResolvedValueOnce({ data: { id: 'q1', status: 'answered', doneIds: ['d1'], pageId: 'p1' } });
    env.api.question.mockResolvedValue({ data: gap({ status: 'answered', outcome: { how: 'yes', by: 'u1', at: '', pageId: 'p1', seen: false } }) });
    await user.click(screen.getByRole('button', { name: 'Yes, keep it' }));
    expect(await screen.findByText('Mira has the answer, and it is on a page now.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the page' })).toHaveAttribute('href', '/weldknow/page/p1');
  });

  it('waits for the other person where they asked it', async () => {
    env.user = 'u2';
    show(gap());
    expect(await screen.findByText('Waiting for an answer.')).toBeInTheDocument();
    expect(screen.getByText('You want to know')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows nothing without access to the pages', async () => {
    env.denied = new Set(['knowledge:read']);
    show(gap());
    await waitFor(() => expect(env.api.question).not.toHaveBeenCalled());
    expect(screen.queryByTestId('message-know-question')).not.toBeInTheDocument();
  });
});
