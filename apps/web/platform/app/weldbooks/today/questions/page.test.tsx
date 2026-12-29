import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AssistantQuestion, Thought } from '@/lib/api/domains/weldbooks-assistant';
import { software, testQuestion } from '../test-question';

type Callbacks = { onSuccess?: (result: unknown) => void; onError?: (error: Error) => void };

const env = vi.hoisted(() => ({
  available: true,
  allowed: new Set<string>(),
  questions: [] as unknown[],
  others: 0,
  answer: vi.fn(),
  undo: vi.fn(),
  think: vi.fn(),
  idea: null as unknown,
  asked: [] as unknown[],
}));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => env.allowed.has(permission) }));
vi.mock('@/components/edition-unavailable-page', () => ({ EditionUnavailablePage: () => <p>unavailable</p> }));
vi.mock('@/components/object-panel', () => ({ useObjectPanelUrlSync: vi.fn() }));
vi.mock('@/components/object-panel/record-link', () => ({ RecordLink: ({ label }: { label: string }) => <span>{label}</span> }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => ({
  AskQuestionDialog: ({ open, defaultText }: { open: boolean; defaultText: string }) => (open ? <p>{defaultText}</p> : null),
}));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatDate: (d: string) => d, formatMoney: (a: string) => `€${a}` }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useWorkspaceMembers: () => ({ data: { data: [{ userId: 'user_mila', name: 'Mila Jansen' }] } }),
}));
vi.mock('@/hooks/queries/use-weldbooks-questions-queries', () => ({
  isQuestionsAvailable: () => true,
  useInfiniteQuestions: () => ({ data: { items: env.asked, totalCount: env.asked.length } }),
}));
vi.mock('../../banking/process/use-process-state', () => ({ useProcessLedger: () => ({ ledgerAccounts: [], taxRates: [] }) }));
vi.mock('@/hooks/queries/use-weldbooks-assistant-queries', () => ({
  isBooksAssistantAvailable: () => env.available,
  isBooksAssistantAiAvailable: () => true,
  useAssistantQuestions: () => ({
    data: { questions: env.questions, total: env.questions.length + env.others, mine: env.questions.length, others: env.others, more: false },
    isError: false,
    refetch: vi.fn(),
  }),
  useAssistantIdea: () => ({ data: env.idea, isLoading: false }),
  useThinkAboutLine: () => ({ mutateAsync: env.think }),
  useAnswerQuestion: () => ({ mutate: env.answer, isPending: false }),
  useUndoAnswer: () => ({ mutate: env.undo, isPending: false }),
}));

import { renderWithProviders } from '../../banking/components/test-utils';
import AssistantQuestionsPage from './page';

const show = (...questions: AssistantQuestion[]) => {
  env.questions = questions;
  return renderWithProviders(<AssistantQuestionsPage />);
};
/** The server's answer to the last call. */
const finish = (mock: typeof env.answer, how: keyof Callbacks, value: unknown) =>
  act(() => (mock.mock.lastCall?.[1] as Callbacks)[how]?.(value as never));

describe('Questions for you', () => {
  beforeEach(() => {
    env.available = true;
    env.allowed = new Set(['banking:read', 'banking:update', 'banking:create']);
    env.others = 0;
    env.idea = null;
    env.asked = [];
    env.answer.mockReset();
    env.undo.mockReset();
    env.think.mockReset();
  });

  it('books a yes, goes to the next question and takes the answer back', async () => {
    const user = userEvent.setup();
    show(
      testQuestion({ id: 'btx_1', kind: 'usual', answer: software, alsoLineIds: ['btx_9'] }),
      testQuestion({ id: 'btx_2', line: { ...testQuestion().line, counterpartyName: 'Cafe' } }),
    );
    await user.click(screen.getByRole('button', { name: 'Yes, book it to Software' }));
    expect(env.answer.mock.lastCall?.[0]).toMatchObject({ lineId: 'btx_1', input: { how: 'category', accountId: 'acc_sw', alsoLineIds: ['btx_9'] } });

    finish(env.answer, 'onSuccess', { id: 'btx_1', booked: ['btx_1', 'btx_9'], skipped: [], rule: null });
    expect(screen.getAllByRole('status')[0]).toHaveTextContent('Booked to Software. And 1 more like it.');
    const next = screen.getByText('What did you buy from Cafe?');
    expect(document.activeElement).toContainElement(next);

    // The answered payment stays in the list, with where it went.
    await user.click(screen.getByRole('button', { name: 'Undo: Adobe' }));
    expect(env.undo.mock.lastCall?.[0]).toEqual({ lineIds: ['btx_1', 'btx_9'], ruleId: null });
    finish(env.undo, 'onSuccess', undefined);
    expect(screen.getByText('Adobe again. Book it to Software, like before?')).toBeInTheDocument();
  });

  it('teaches a rule when asked to, and never for who may not make one', async () => {
    const user = userEvent.setup();
    const { unmount } = show(testQuestion({ kind: 'usual', answer: software }));
    await user.click(screen.getByRole('checkbox', { name: 'Always do this for Adobe' }));
    await user.click(screen.getByRole('button', { name: 'Yes, book it to Software' }));
    expect(env.answer.mock.lastCall?.[0].input.remember).toBe(true);
    unmount();

    env.allowed.delete('banking:create');
    show(testQuestion({ kind: 'usual', answer: software }));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('keeps the question and says why when it was not booked', async () => {
    const user = userEvent.setup();
    show(testQuestion({ kind: 'usual', answer: software }));
    await user.click(screen.getByRole('button', { name: 'Yes, book it to Software' }));
    finish(env.answer, 'onError', new Error('The period is closed'));
    expect(screen.getByRole('alert')).toHaveTextContent('This could not be booked: The period is closed');
    expect(screen.getByRole('button', { name: 'Yes, book it to Software' })).toBeInTheDocument();
  });

  it('reads the person’s own words and books only after a yes', async () => {
    const user = userEvent.setup();
    const thought: Thought = { action: 'category', answer: software, remember: false, sure: true, why: '' };
    env.think.mockResolvedValue(thought);
    show(testQuestion());
    await user.type(screen.getByPlaceholderText('Or say what it was…'), 'photoshop{Enter}');
    expect(env.think).toHaveBeenCalledWith({ lineId: 'btx_1', text: 'photoshop' });
    expect(await screen.findByText('I understand: Software.')).toBeInTheDocument();
    expect(env.answer).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Yes, do that' }));
    expect(env.answer.mock.lastCall?.[0].input).toMatchObject({ how: 'category', accountId: 'acc_sw' });
  });

  it('offers the guess of the AI first', () => {
    env.idea = { action: 'category', answer: software, remember: false, sure: false, why: 'Adobe sells software.' };
    show(testQuestion());
    expect(screen.getByText('My guess: Software. Adobe sells software.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Software' })).toBeInTheDocument();
  });

  it('goes from payment to payment in any order, and asks a colleague', async () => {
    const user = userEvent.setup();
    show(testQuestion({ id: 'btx_1' }), testQuestion({ id: 'btx_2', line: { ...testQuestion().line, counterpartyName: 'Cafe' } }));
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('What did you buy from Cafe?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Adobe/ }));
    expect(screen.getByText('What did you buy from Adobe?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Cafe/ }));
    expect(screen.getByRole('button', { name: /Cafe/ })).toHaveAttribute('aria-current', 'true');
    await user.click(screen.getByRole('button', { name: 'Ask someone else' }));
    expect(screen.getByText('What was the payment of €45.00 to Cafe on 2026-12-01 for?')).toBeInTheDocument();
  });

  it('says who it was meant for when it waited too long', () => {
    show(testQuestion({ waited: true, askedTo: ['user_mila'] }));
    expect(screen.getByText('Meant for Mila Jansen, but it has waited too long.')).toBeInTheDocument();
  });

  it('shows the question without answers to who may only read', () => {
    env.allowed = new Set(['banking:read']);
    show(testQuestion({ kind: 'usual', answer: software }));
    expect(screen.getByText('You can look at the questions, but not answer them.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Yes/ })).not.toBeInTheDocument();
  });

  it('is done when nothing is left, and says what waits for others', () => {
    env.others = 2;
    show();
    expect(screen.getByText('No questions left')).toBeInTheDocument();
    expect(screen.getByText('2 questions are waiting for colleagues.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Include colleagues’ questions' })).toBeInTheDocument();
  });

  it('reads what a colleague answered, and books nothing before a yes', async () => {
    const user = userEvent.setup();
    env.asked = [{ recordId: 'btx_1', status: 'answered', askedTo: [], lastReply: { by: { id: 'user_mila', name: 'Mila' }, text: 'Our software' } }];
    env.think.mockResolvedValue({ action: 'category', answer: software, remember: false, sure: true, why: '' } satisfies Thought);
    show(testQuestion({ id: 'btx_1' }));
    expect(screen.getByText('Mila says: “Our software”')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this answer' }));
    expect(env.think).toHaveBeenCalledWith({ lineId: 'btx_1', text: 'Our software' });
    expect(env.answer).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Yes, do that' }));
    expect(env.answer.mock.lastCall?.[0]).toMatchObject({ lineId: 'btx_1', input: { accountId: 'acc_sw' } });
  });

  it('says who has a day off', () => {
    show(testQuestion({ askedTo: ['user_mila'], waited: true, away: true }));
    expect(screen.getByText('Meant for Mila Jansen, who has a day off.')).toBeInTheDocument();
  });
});
