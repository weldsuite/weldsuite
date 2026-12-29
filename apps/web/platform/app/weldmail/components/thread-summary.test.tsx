import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({
  threadSummary: vi.fn(),
  available: true,
  toastError: vi.fn(),
}));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ mailAi: { threadSummary: state.threadSummary } }) }));
vi.mock('@/lib/edition', async (original) => ({
  ...(await original<typeof import('@/lib/edition')>()),
  isFeatureAvailable: () => state.available,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.toastError } }));

import { renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { ThreadSummary, summarisedConversation, summaryParts } from './thread-summary';

const messages = [1, 2, 3, 4].map((n) => ({ id: `msg_${n}`, date: new Date(2026, 2, n) }));
const answer = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
const made = (summary: string | null) =>
  answer({ success: true, data: { summary, messageCount: 4, createdAt: null }, meta: { ai: { provider: 'mistral', region: 'eu' } } });

beforeEach(() => {
  state.threadSummary.mockReset();
  state.toastError.mockReset();
  state.available = true;
});

describe('summarisedConversation', () => {
  it('counts sent and received mail and finds the newest', () => {
    expect(
      summarisedConversation([
        messages[2]!,
        messages[3]!,
        messages[0]!,
        { id: 'draft', date: new Date(2026, 5, 1), isDraft: true },
        { id: 'trash', date: new Date(2026, 5, 1), isDeleted: true },
        { id: 'later', date: new Date(2026, 5, 1), sendStatus: 'scheduled' },
      ]),
    ).toEqual({ newestId: 'msg_4', count: 3 });
    expect(summarisedConversation([])).toEqual({ newestId: '', count: 0 });
  });
});

describe('summaryParts', () => {
  it.each([
    ['One.\n\n- Two.\n• Three.', { lead: 'One.', points: ['Two.', 'Three.'] }],
    ['A summary from before - with a dash.', { lead: 'A summary from before - with a dash.', points: [] }],
    ['- Only.\n* Points.', { lead: '', points: ['Only.', 'Points.'] }],
    ['', { lead: '', points: [] }],
  ])('splits %j', (text, parts) => {
    expect(summaryParts(text)).toEqual(parts);
  });
});

describe('ThreadSummary', () => {
  it('shows the summary of a long conversation and makes a new one when asked', async () => {
    state.threadSummary.mockImplementation(({ regenerate }) => made(regenerate ? 'Second.' : 'First.'));
    const user = userEvent.setup();
    renderWithProviders(<ThreadSummary messages={messages} account={{ aiSettings: null }} />);
    expect(await screen.findByText('First.', { selector: 'p' })).toBeInTheDocument();
    expect(state.threadSummary).toHaveBeenCalledExactlyOnceWith({ messageId: 'msg_4' });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    await user.click(screen.getByRole('button', { name: 'Summarize again' }));
    expect(await screen.findByText('Second.', { selector: 'p' })).toBeInTheDocument();
    expect(state.threadSummary).toHaveBeenLastCalledWith({ messageId: 'msg_4', regenerate: true });

    await user.click(screen.getByRole('button', { name: 'Summary' }));
    // Folded away, only the one-line preview in the row is left.
    expect(screen.getByText('Second.')).toHaveAttribute('aria-hidden', 'true');
  });

  it('lists the points under the opening sentence', async () => {
    state.threadSummary.mockImplementation(() => made('Moving to Tuesdays.\n- Ana confirmed 10:00.\n- Bo sends the address.'));
    renderWithProviders(<ThreadSummary messages={messages} account={{ aiSettings: null }} />);
    const points = await screen.findAllByRole('listitem');
    expect(points.map((p) => p.textContent)).toEqual(['Ana confirmed 10:00.', 'Bo sends the address.']);
    expect(screen.getByRole('paragraph')).toHaveTextContent('Moving to Tuesdays.');
  });

  it.each([
    ['a short conversation', messages.slice(1), { aiSettings: null }, true],
    ['a mailbox that switched it off', messages, { aiSettings: { threadSummaries: false } }, true],
    ['a mailbox that is still loading', messages, undefined, true],
    ['an install without AI', messages, { aiSettings: null }, false],
  ])('asks nothing for %s', (_case, thread, account, available) => {
    state.available = available;
    renderWithProviders(<ThreadSummary messages={thread} account={account} />);
    expect(screen.queryByRole('region', { name: 'Summary' })).not.toBeInTheDocument();
    expect(state.threadSummary).not.toHaveBeenCalled();
  });

  it('stays out of the way when the summary cannot be made', async () => {
    state.threadSummary.mockImplementation(() =>
      answer({ success: false, error: { code: 'insufficient_credits', message: 'Insufficient credits.' } }),
    );
    renderWithProviders(<ThreadSummary messages={messages} account={{ aiSettings: null }} />);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Summary' })).not.toBeInTheDocument());
    expect(state.threadSummary).toHaveBeenCalledTimes(1);
    expect(state.toastError).not.toHaveBeenCalled();
  });

  it('keeps the old summary and says so when a new one fails', async () => {
    state.threadSummary.mockImplementation(({ regenerate }) =>
      regenerate ? answer({ success: false, error: { code: 'ai_request_failed', message: 'x' } }) : made('First.'),
    );
    const user = userEvent.setup();
    renderWithProviders(<ThreadSummary messages={messages} account={{ aiSettings: null }} />);
    await screen.findByText('First.', { selector: 'p' });
    await user.click(screen.getByRole('button', { name: 'Summarize again' }));
    await waitFor(() => expect(state.toastError).toHaveBeenCalled());
    expect(screen.getByText('First.', { selector: 'p' })).toBeInTheDocument();
  });
});
