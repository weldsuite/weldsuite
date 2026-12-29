import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { software, testQuestion } from '@/app/weldbooks/today/test-question';

const env = vi.hoisted(() => ({
  allowed: new Set<string>(),
  type: 'bank_transaction',
  question: null as unknown,
  answer: vi.fn(),
  undo: vi.fn(),
  send: vi.fn(),
}));

vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (permission: string) => env.allowed.has(permission),
  usePermissions: () => ({ can: () => true }),
}));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatDate: (d: string) => d, formatMoney: (a: string) => `€${a}` }),
}));
vi.mock('@/hooks/queries/use-weldbooks-questions-queries', () => ({ isQuestionsAvailable: () => true, invalidateAfterQuestion: vi.fn(), useSetQuestionStatus: vi.fn() }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannel: () => ({ data: { data: { entityType: env.type, entityId: 'btx_1' } } }),
  useSendMessage: () => ({ mutate: env.send, isPending: false }),
}));
vi.mock('@/hooks/queries/use-weldbooks-assistant-queries', () => ({
  isBooksAssistantAvailable: () => true,
  useAssistantQuestion: () => ({ data: env.question, isLoading: false }),
  useAnswerQuestion: () => ({ mutate: env.answer, isPending: false }),
  useUndoAnswer: () => ({ mutate: env.undo, isPending: false }),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import { MessagePaymentQuestion } from './message-payment-question';

const message = { id: 'msg_1', authorId: 'user_sam', metadata: { question: { status: 'open', askedTo: ['user_mila'] } } };
const show = (over: object = {}) =>
  renderWithProviders(
    <MessagePaymentQuestion message={{ ...message, ...over }} channelId="ch_1" membersMap={new Map([['user_sam', 'Sam']])} />,
  );
const card = () => screen.queryByTestId('message-payment-question');

describe('a question about a payment in WeldChat', () => {
  beforeEach(() => {
    env.allowed = new Set(['banking:read', 'banking:update']);
    env.type = 'bank_transaction';
    env.question = testQuestion({ choices: [software] });
    for (const mock of [env.answer, env.undo, env.send]) mock.mockReset();
  });

  it('books the answer that is tapped, and takes it back', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Software' }));
    expect(env.answer.mock.lastCall?.[0]).toMatchObject({ lineId: 'btx_1', input: { how: 'category', accountId: 'acc_sw' } });
    act(() => env.answer.mock.lastCall?.[1].onSuccess({ booked: ['btx_1'], skipped: [], rule: null }));
    expect(screen.getByRole('status')).toHaveTextContent('This went to Software.');
    await user.click(screen.getByRole('button', { name: 'Change my answer' }));
    expect(env.undo.mock.lastCall?.[0]).toEqual({ lineIds: ['btx_1'], ruleId: null });
  });

  it('sends the answer to who asked when the person may not book', async () => {
    const user = userEvent.setup();
    env.allowed = new Set(['banking:read']);
    show();
    await user.click(screen.getByRole('button', { name: 'It was private' }));
    expect(env.answer).not.toHaveBeenCalled();
    expect(env.send.mock.lastCall?.[0]).toEqual({ channelId: 'ch_1', content: 'It was private', parentId: 'msg_1' });
    act(() => env.send.mock.lastCall?.[1].onSuccess());
    expect(screen.getByRole('status')).toHaveTextContent('Your answer is with Sam.');
  });

  it('shows nothing for another record, a closed question or a booked payment', () => {
    env.type = 'invoice';
    show();
    expect(card()).toBeNull();
    env.type = 'bank_transaction';
    show({ metadata: { question: { status: 'resolved' } } });
    expect(card()).toBeNull();
    env.question = null;
    show();
    expect(card()).toBeNull();
  });
});
