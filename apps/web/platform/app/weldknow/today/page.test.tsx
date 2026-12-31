/** Today: what waits first, what was done, the first day, and the answer to a question. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { KnowToday } from '@weldsuite/app-api-client/schemas/know-assistant';
import { answer, newPage, question, quiet } from '../test/fixtures';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  ai: true,
  params: '',
  push: vi.fn(),
  replace: vi.fn(),
  message: vi.fn(),
  api: { today: vi.fn(), look: vi.fn(), ask: vi.fn(), tell: vi.fn(), askColleague: vi.fn(), check: vi.fn(), uncheck: vi.fn(), undo: vi.fn(), answer: vi.fn(), readIn: vi.fn() },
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
  useRouter: () => ({ push: env.push, replace: env.replace }),
  useSearchParams: () => new URLSearchParams(env.params),
}));
vi.mock('@tanstack/react-router', async (original) => ({ ...(await original<object>()), useNavigate: () => vi.fn() }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u1', firstName: 'Sam' } }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ knowAssistant: env.api }), useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isFeatureAvailable: () => env.ai }));
vi.mock('@/components/accounting/questions/ask-question-dialog', () => {
  const members = [{ userId: 'u2', name: 'Mira' }, { userId: 'u1', name: 'Sam' }];
  return { useAskableMembers: () => members };
});
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  knowledgeKeys: { all: ['knowledge'] },
  useKnowledgeSpaces: () => ({ data: { data: [{ id: 'ks1', kind: 'team', isMember: true, canWrite: true }] } }),
}));
vi.mock('@/hooks/use-installed-apps', () => ({
  useInstalledApps: () => ({ data: ['weldflow', 'weldmeet', 'weldmail'].map((appCode) => ({ appCode, status: 'active' })) }),
}));
vi.mock('../components/create-space-dialog', () => ({ CreateSpaceDialog: () => null }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/app-assistant/composer', () => ({
  AssistantComposer: ({ placeholder, onSubmit }: { placeholder: string; onSubmit: (text: string) => void }) => (
    <button type="button" onClick={() => onSubmit('What does a visit cost?')}>
      {placeholder}
    </button>
  ),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import TodayPage from './page';

async function open(today: Partial<KnowToday> = {}) {
  env.api.today.mockResolvedValue({ data: { ...quiet, ...today } });
  renderWithProviders(<TodayPage />);
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup();
}
async function ask(over: Parameters<typeof answer>[0]) {
  env.params = 'ask=What+does+a+visit+cost%3F';
  env.api.ask.mockResolvedValue({ data: answer(over) });
  renderWithProviders(<TodayPage />);
  await waitFor(() => expect(env.api.ask).toHaveBeenCalledWith({ question: 'What does a visit cost?', locale: 'en' }));
  return userEvent.setup();
}

beforeEach(() => {
  env.denied = new Set();
  env.ai = true;
  env.params = '';
  for (const call of [env.push, env.replace, toast.success, toast.error, ...Object.values(env.api)]) call.mockReset();
  env.api.look.mockResolvedValue({ data: { looked: true, found: 0, changed: 0 } });
});

describe('Today', () => {
  it('says that nothing waits when nothing does', async () => {
    await open();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/, Sam$/);
    expect(screen.getByText('Nothing waits for you.')).toBeInTheDocument();
    expect(env.api.look).not.toHaveBeenCalled();
  });

  it('counts what was answered last week', async () => {
    await open({ answers: { answered: 12, unanswered: 1, pages: 5 } });
    expect(screen.getByText('Last week I answered 12 questions from your pages. One I could not answer.')).toBeInTheDocument();
  });

  it('takes the person through the questions, and lists a written page apart', async () => {
    await open({ questions: [question(), question({ id: 'q2' }), question({ id: 'q3', kind: 'draft', text: 'I wrote “Oiling oak”', edits: [], page: newPage })] });
    expect(screen.getByText('I have 2 questions about how you work')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Take me through them/ })).toHaveAttribute('href', '/weldknow/questions?question=q1');
    expect(screen.getByRole('link', { name: /Read it/ })).toHaveAttribute('href', '/weldknow/questions?question=q3');
  });

  it('keeps a page for half a year with one click, and takes that back', async () => {
    env.api.check.mockResolvedValue({ data: {} });
    env.api.uncheck.mockResolvedValue({ data: {} });
    const user = await open({ check: { pageId: 'p1', title: 'Prices', line: 'A visit costs 50 euros', at: '2026-05-01T09:00:00Z' } });
    await user.click(screen.getByRole('button', { name: /Still right/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(env.api.check).toHaveBeenCalledWith('p1');
    toast.success.mock.calls[0]![1].action.onClick();
    await waitFor(() => expect(env.api.uncheck).toHaveBeenCalledWith('p1'));
  });

  it('looks for what is new once, when it is time', async () => {
    await open({ lookDue: true });
    await waitFor(() => expect(env.api.look).toHaveBeenCalledTimes(1));
    expect(env.api.look).toHaveBeenCalledWith('en');
  });

  it('takes back what was done', async () => {
    env.api.undo.mockResolvedValue({ data: { id: 'd1' } });
    const user = await open({
      done: [{ id: 'd1', what: 'page_changed', why: 'told', params: { title: 'Prices', after: '50 euros' }, entityType: null, entityId: null, at: '2026-12-29T09:00:00Z', canUndo: true, undone: false }],
    });
    await user.click(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(env.api.undo).toHaveBeenCalledWith('d1'));
  });

  it('asks from the field at the bottom', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: /Ask me something/ }));
    expect(env.push).toHaveBeenCalledWith('/weldknow?ask=What%20does%20a%20visit%20cost%3F');
  });
});

describe('the first day', () => {
  it('reads what is chosen, mail only when they say so, and goes on to the questions', async () => {
    env.api.readIn.mockResolvedValue({ data: { read: 3, questions: [question()] } });
    const user = await open({ empty: true });
    // WeldDesk is not installed here.
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.getByRole('checkbox', { name: /The mail you sent/ })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Start reading' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldknow/questions'));
    expect(env.api.readIn).toHaveBeenCalledWith({ sources: ['projects', 'meetings'], locale: 'en' });
  });

  it('offers the ways without AI where there is none', async () => {
    env.ai = false;
    await open({ empty: true });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Bring pages/ })).toHaveAttribute('href', '/weldknow/import');
  });
});

describe('the first day, when nothing comes of it', () => {
  it('says that nothing was found, and does not go on', async () => {
    env.api.readIn.mockResolvedValue({ data: { read: 3, questions: [] } });
    const user = await open({ empty: true });
    await user.click(screen.getByRole('checkbox', { name: /The mail you sent/ }));
    await user.click(screen.getAllByRole('checkbox')[0]!);
    await user.click(screen.getByRole('button', { name: 'Start reading' }));
    expect(await screen.findByText('I found nothing to learn from yet. Tell me something about your work, or write the first page yourself.')).toBeInTheDocument();
    expect(env.api.readIn).toHaveBeenCalledWith({ sources: ['meetings', 'mail'], locale: 'en' });
    expect(env.push).not.toHaveBeenCalled();
  });
});

describe('an answer', () => {
  it('names the page behind each sentence', async () => {
    await ask({});
    expect(await screen.findByText(/A visit costs 50 euros\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Page 1: Prices' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Prices' })).toHaveAttribute('href', '/weldknow/page/p1');
    expect(screen.getByText(/Mira keeps this page/)).toBeInTheDocument();
  });

  it('takes a correction as something told', async () => {
    const user = await ask({});
    await user.click(await screen.findByRole('button', { name: 'This is not right' }));
    await user.type(screen.getByRole('textbox', { name: 'Tell me what it should be' }), 'It is 55{Enter}');
    expect(env.push).toHaveBeenCalledWith(`/weldknow?tell=${encodeURIComponent('What does a visit cost? It is 55')}`);
  });

  it('passes a question no page answers to who may know', async () => {
    env.api.askColleague.mockResolvedValue({ data: question({ id: 'q9', kind: 'gap' }) });
    const user = await ask({ answered: false, parts: [], sources: [], people: ['u2'] });
    expect(await screen.findByText('No page says this')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ask Mira' }));
    expect(await screen.findByText('Mira has the question. The answer comes on your Today.')).toBeInTheDocument();
    expect(env.api.askColleague).toHaveBeenCalledWith({ question: 'What does a visit cost?', to: 'u2' });
  });

  it('goes on to the changes when they told something', async () => {
    env.api.tell.mockResolvedValue({ data: question({ id: 'q7', kind: 'tell' }) });
    await ask({ telling: true, answered: false, parts: [], sources: [] });
    await waitFor(() => expect(env.replace).toHaveBeenCalledWith('/weldknow/questions?question=q7'));
  });

  it('says so when somebody who may only read tells something', async () => {
    env.denied = new Set(['knowledge:update']);
    env.params = 'tell=We+close+at+five';
    renderWithProviders(<TodayPage />);
    expect(await screen.findByText(/You can read these pages but not change them/)).toBeInTheDocument();
    expect(env.api.tell).not.toHaveBeenCalled();
  });

  it('asks somebody else, and says so when that does not work', async () => {
    env.api.askColleague.mockRejectedValue(new Error('No connection'));
    const user = await ask({ answered: false, parts: [], sources: [], people: [] });
    await user.click(await screen.findByRole('button', { name: 'Ask somebody else' }));
    // Not the person themselves.
    expect(await screen.findAllByRole('option')).toHaveLength(1);
    await user.click(screen.getByRole('option', { name: 'Mira' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String), { description: 'No connection' }));
  });

  it('lets the person write it down themselves', async () => {
    env.api.askColleague.mockResolvedValue({ data: question({ id: 'q9', kind: 'gap' }) });
    const user = await ask({ answered: false, parts: [], sources: [], people: [] });
    await user.click(await screen.findByRole('button', { name: 'I know it myself' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldknow/questions?question=q9'));
    expect(env.api.askColleague).toHaveBeenCalledWith({ question: 'What does a visit cost?' });
  });

  it('tells it again after it did not arrive', async () => {
    env.params = 'tell=We+close+at+five';
    env.api.tell.mockRejectedValueOnce(new Error('No connection')).mockResolvedValue({ data: question({ id: 'q7', kind: 'tell' }) });
    renderWithProviders(<TodayPage />);
    expect(await screen.findByText('No connection')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /again/i }));
    await waitFor(() => expect(env.replace).toHaveBeenCalledWith('/weldknow/questions?question=q7'));
  });
});
