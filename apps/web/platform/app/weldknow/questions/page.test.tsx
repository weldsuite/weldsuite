/** The questions: what each says, what an answer sends, and how it is taken back. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { KnowQuestion } from '@weldsuite/app-api-client/schemas/know-assistant';
import { edit, newPage, question } from '../test/fixtures';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  params: '',
  api: { questions: vi.fn(), answer: vi.fn(), undo: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
  useCan: (permission: string) => !env.denied.has(permission),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useSearchParams: () => new URLSearchParams(env.params),
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ knowAssistant: env.api }), useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isFeatureAvailable: () => true, isModuleOffered: () => false }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => {
  const members = [{ userId: 'u2', name: 'Mira' }];
  return { useAskableMembers: () => members };
});
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  knowledgeKeys: { all: ['knowledge'] },
  useKnowledgeSpaces: () => ({ data: { data: [] } }),
  useKnowledgePage: () => ({
    isLoading: false,
    data: { data: { contentJson: [{ type: 'paragraph', content: [{ type: 'text', text: 'A visit costs 45 euros' }] }] } },
  }),
}));
vi.mock('@/components/weldagent/chat/chat-message', () => ({ AssistantMessage: ({ content }: { content: string }) => <div>{content}</div> }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import QuestionsPage from './page';

const lead = () => within(screen.getByTestId('work-lead'));
async function open(...questions: KnowQuestion[]) {
  env.api.questions.mockResolvedValue({ data: questions });
  renderWithProviders(<QuestionsPage />);
  await screen.findByTestId('work-lead');
  return userEvent.setup();
}

beforeEach(() => {
  env.denied = new Set();
  env.params = '';
  for (const call of [toast.success, toast.error, ...Object.values(env.api)]) call.mockReset();
  env.api.answer.mockImplementation(async (id: string) => ({ data: { id, status: 'answered', doneIds: ['d1'], pageId: 'p1' } }));
});

describe('the questions', () => {
  it('changes the page after a yes, and takes it back from the message', async () => {
    const user = await open(question());
    expect(lead().getByText('Does a visit cost 50 euros now?')).toBeInTheDocument();
    expect(screen.getByText('A visit costs 45 euros').tagName).toBe('DEL');
    expect(screen.getByText('A visit costs 50 euros').tagName).toBe('INS');
    await user.click(lead().getByRole('button', { name: 'Yes, change it' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q1', { how: 'yes' }));
    expect(await screen.findByText('Those were all my questions')).toBeInTheDocument();
    env.api.undo.mockResolvedValue({ data: { id: 'd1' } });
    toast.success.mock.calls[0]![1].action.onClick();
    await waitFor(() => expect(env.api.undo).toHaveBeenCalledWith('d1'));
  });

  it('opens the question of the link', async () => {
    env.params = 'question=q2';
    await open(question(), question({ id: 'q2', text: 'The second?' }));
    expect(lead().getByText('The second?')).toBeInTheDocument();
  });

  it('lets a person choose between two pages that disagree', async () => {
    const user = await open(question({ kind: 'conflict', edits: [edit({ pageId: 'pB', title: 'Site', before: '45 euros' }), edit({ pageId: 'pA', title: 'Prices', before: '50 euros' })] }));
    await user.click(lead().getByRole('button', { name: 'As in “Prices”' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q1', { how: 'a' }));
  });

  it('reads their own words back as a page before it is kept', async () => {
    const gap = question({ kind: 'gap', text: 'How do we oil oak?', edits: [], sources: [], askedBy: 'u2' });
    env.api.answer.mockResolvedValueOnce({ data: { ...gap, page: newPage } });
    const user = await open(gap);
    expect(screen.getByText('Mira wants to know')).toBeInTheDocument();
    await user.type(lead().getByRole('textbox'), 'Twice, a day apart{Enter}');
    expect(await screen.findByRole('heading', { name: 'Oiling oak' })).toBeInTheDocument();
    expect(env.api.answer).toHaveBeenCalledWith('q1', { how: 'words', text: 'Twice, a day apart', locale: 'en' });
    await user.click(lead().getByRole('button', { name: 'Yes, keep it' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenLastCalledWith('q1', { how: 'yes', spaceId: 'ks1' }));
  });

  it('offers no answers to someone who may only read', async () => {
    env.denied = new Set(['knowledge:update']);
    await open(question());
    expect(lead().queryByRole('button', { name: 'Yes, change it' })).not.toBeInTheDocument();
    expect(lead().queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('changes only the first of two pages when that is the answer', async () => {
    const user = await open(question({ edits: [edit({ pageId: 'pA', title: 'Prices' }), edit({ pageId: 'pB', title: 'Site' })] }));
    await user.click(lead().getByRole('button', { name: /Only.*Prices/ }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q1', { how: 'yes', pages: ['pA'] }));
  });

  it.each([
    ['no', question({ kind: 'draft', edits: [], page: newPage }), /throw it away/i],
    ['later', question({ kind: 'gap', edits: [], sources: [] }), /not now/i],
  ])('says what came of the answer "%s"', async (how, asked, button) => {
    env.api.answer.mockResolvedValue({ data: { id: 'q1', status: 'answered', doneIds: [], pageId: null } });
    const user = await open(asked);
    await user.click(lead().getByRole('button', { name: button }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(env.api.answer).toHaveBeenCalledWith('q1', { how });
  });

  it('gives a question to a colleague', async () => {
    env.api.answer.mockResolvedValue({ data: { id: 'q1', status: 'open', doneIds: [], pageId: null } });
    const user = await open(question());
    await user.click(lead().getByRole('button', { name: /ask/i }));
    await user.click(await screen.findByRole('option', { name: 'Mira' }));
    await waitFor(() => expect(env.api.answer).toHaveBeenCalledWith('q1', { how: 'ask', to: 'u2' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Mira')));
  });

  it('keeps the question when the answer did not arrive', async () => {
    env.api.answer.mockRejectedValue(new Error('The page changed since'));
    const user = await open(question());
    await user.click(lead().getByRole('button', { name: 'Yes, change it' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String), { description: 'The page changed since' }));
    expect(lead().getByText('Does a visit cost 50 euros now?')).toBeInTheDocument();
  });
});
