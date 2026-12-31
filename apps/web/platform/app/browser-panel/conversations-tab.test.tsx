import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Company } from '@/components/objects/company/use-company-data';

const env = vi.hoisted(() => ({ get: vi.fn(), people: [] as unknown[], peopleLoading: false }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({}), useAppApiClient: () => ({ getClient: async () => ({ get: env.get }) }) }));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompanyPeople: () => ({ data: env.peopleLoading ? undefined : { data: env.people }, isLoading: env.peopleLoading }),
}));
const openInNewTab = vi.hoisted(() => vi.fn());
vi.mock('@/lib/open-in-new-tab', async (original) => ({ ...(await original<object>()), openInNewTab }));

import { ConversationsTab } from './conversations-tab';

const works = (email: string | null, more = {}) => ({ person: { id: `per_${email}`, email }, endedAt: null, ...more });
const conversation = (id: string, more = {}) => ({
  id, title: `Question ${id}`, name: null, conversationNumber: 1, createdAt: '2026-01-01T10:00:00Z', lastMessageAt: null, lastMessagePreview: null, ...more,
});
const asked = () => env.get.mock.calls.map(([path]) => new URLSearchParams(String(path).split('?')[1]).get('email'));

function mount(email: string | null = 'Info@acme.test') {
  render(
    <I18nProvider initialLanguage="en">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConversationsTab company={{ id: 'com_1', displayName: 'Acme', email } as Company} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("a company's conversations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.people = [];
    env.peopleLoading = false;
    env.get.mockResolvedValue({ data: [] });
  });

  it('are looked up for the company and who works there now, four addresses at most', async () => {
    env.people = [
      works('INFO@acme.test'),
      works('left@acme.test', { endedAt: '2025-01-01' }),
      works(null),
      { person: null },
      ...['a', 'b', 'c', 'd'].map((name) => works(`${name}@acme.test`)),
    ];
    mount();
    await waitFor(() => expect(asked()).toEqual(['info@acme.test', 'a@acme.test', 'b@acme.test', 'c@acme.test']));
    expect(env.get.mock.calls[0]![0]).toBe('/desk/conversations?email=info%40acme.test&sort=newest&limit=25');
  });

  it('show their last message, and open in a tab', async () => {
    env.get.mockResolvedValue({
      data: [conversation('con_1', { lastMessagePreview: 'Where is my order?' }), conversation('con_2', { title: null, name: 'Jo Smit' })],
    });
    mount();
    expect(await screen.findByText('Where is my order?')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Jo Smit' }));
    expect(openInNewTab).toHaveBeenCalledWith('/welddesk/inbox/con_2');
  });

  it('say so when there are none, also for a company without an address', async () => {
    mount(null);
    expect(await screen.findByText('No conversations yet')).toBeTruthy();
    expect(env.get).not.toHaveBeenCalled();
  });

  it("don't say there are none before the people are known", () => {
    env.peopleLoading = true;
    mount(null);
    expect(screen.queryByText('No conversations yet')).toBeNull();
  });

  it('can be asked for again when they could not be loaded', async () => {
    env.get.mockRejectedValueOnce(new Error('Helpdesk is down'));
    mount();
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    env.get.mockResolvedValue({ data: [conversation('con_1')] });
    await userEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Question con_1' })).toBeTruthy();
  });
});
