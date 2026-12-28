/** "Was this article helpful?" on an article: the answer reaches the server, once. */

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { I18nProvider } from '@weldsuite/i18n/provider';

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ id: 'art_1' }), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/api/use-app-api', () => {
  const getClient = async () => client;
  return { useAppApiClient: () => ({ getClient }), useAppApi: () => ({ getClient }) };
});

import ArticlePage from './page';

const article = {
  id: 'art_1',
  title: 'Returns',
  content: 'How to return an order',
  status: 'draft',
  visibility: 'internal',
  updatedAt: '2026-12-01T00:00:00.000Z',
  helpfulCount: 3,
  notHelpfulCount: 0,
};

function open() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLanguage="en">{children}</I18nProvider>
    </QueryClientProvider>
  );
  render(<ArticlePage />, { wrapper });
  return userEvent.setup();
}

beforeEach(() => {
  vi.resetAllMocks();
  let helpfulCount = article.helpfulCount;
  client.get.mockImplementation(async () => ({ data: { ...article, helpfulCount } }));
  client.post.mockImplementation(async () => {
    helpfulCount += 1;
    return { data: { helpfulCount, notHelpfulCount: 0 } };
  });
});

describe('Was this article helpful?', () => {
  it('stores the answer and shows the new count, once per visit', async () => {
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'Yes (3)' }));

    expect(client.post).toHaveBeenCalledWith('/articles/art_1/feedback', { helpful: true });
    expect(await screen.findByRole('button', { name: 'Yes (4)', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Thank you for your feedback!');

    await user.click(screen.getByRole('button', { name: 'No (0)' }));
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('says so when the answer was not stored, and lets it be given again', async () => {
    client.post.mockRejectedValueOnce(new Error('offline'));
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'No (0)' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to record feedback'));
    expect(screen.queryByText('Thank you for your feedback!')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'No (0)' }));
    expect(client.post).toHaveBeenCalledTimes(2);
  });
});

it('writes the status in words and offers to load a failed article again', async () => {
  client.get.mockRejectedValueOnce(new Error('offline'));
  const user = open();
  await user.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Draft')).toBeInTheDocument();
});
