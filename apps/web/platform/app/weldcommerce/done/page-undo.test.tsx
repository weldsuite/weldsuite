import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CommerceDone } from '@weldsuite/app-api-client/schemas/commerce-assistant';

const client = vi.hoisted(() => ({
  get: vi.fn(),
  getRaw: vi.fn(),
  post: vi.fn(),
  postForm: vi.fn(),
  postBinary: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const env = vi.hoisted(() => ({ allowed: true, toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/lib/i18n/provider', async () => (await import('../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../test/setup')).LinkStub }));
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('sonner', () => ({ toast: env.toast }));

import CommerceDonePage from './page';

const done: CommerceDone = {
  id: 'd1',
  what: 'sent_payment_link',
  why: 'payment_failed',
  params: { customer: 'Acme' },
  entityType: null,
  entityId: null,
  at: '2026-12-30T08:00:00Z',
  canUndo: true,
  undone: false,
};
const page = (items: CommerceDone[], hasMore = false) => ({ data: { sinceYesterday: items.length, hasMore, items } });

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CommerceDonePage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  env.allowed = true;
  env.toast.success.mockReset();
  env.toast.error.mockReset();
  client.get.mockReset().mockResolvedValue(page([done]));
  client.post.mockReset().mockResolvedValue({ data: { id: 'd1' } });
});

describe('taking back what was done', () => {
  it('says that it worked, or why not', async () => {
    client.post.mockRejectedValueOnce(new Error('The link was paid already.'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Sent Acme a new link to pay' }));
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/done/d1/undo', {});
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('The link was paid already.'));
    expect(env.toast.success).not.toHaveBeenCalled();

    client.get.mockResolvedValue(page([{ ...done, undone: true }]));
    await userEvent.click(screen.getByRole('button', { name: 'Undo: Sent Acme a new link to pay' }));
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Taken back.'));
    expect(await screen.findByText('Undone')).toBeInTheDocument();
  });

  it('is not offered to someone who may not change orders', async () => {
    env.allowed = false;
    show();
    expect(await screen.findByText('Sent Acme a new link to pay')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('the list of what was done', () => {
  it('goes further back from the last one shown', async () => {
    client.get
      .mockResolvedValueOnce(page([done], true))
      .mockResolvedValue(page([{ ...done, id: 'd0', params: { customer: 'Zeta' }, at: '2026-12-29T08:00:00Z' }]));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Sent Zeta a new link to pay')).toBeInTheDocument();
    expect(decodeURIComponent(String(client.get.mock.calls.at(-1)?.[0]))).toContain('before=2026-12-30T08:00:00Z');
    expect(screen.getByText('Sent Acme a new link to pay')).toBeInTheDocument();
  });

  it('says when there is nothing yet, and where to change what may be done', async () => {
    client.get.mockResolvedValue(page([]));
    show();
    expect(await screen.findByText('Nothing yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'What I may do' })).toHaveAttribute('href', '/settings/apps/weldcommerce');
  });

  it('offers to try again when it cannot be loaded', async () => {
    client.get.mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText('This list could not be loaded.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(await screen.findByText('Sent Acme a new link to pay')).toBeInTheDocument();
  });
});
