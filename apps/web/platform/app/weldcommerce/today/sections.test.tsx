import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ApprovalQuestion, CommerceDone, OrderQuestion } from '@weldsuite/app-api-client/schemas/commerce-assistant';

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
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('sonner', () => ({ toast: env.toast }));

import { LimitPicture } from './limit-picture';
import { DoneSection, QuestionCard } from './sections';

const base = { id: 'q1', orderId: 'ord_1', orderNumber: '1001', customerName: 'Kim', customerEmail: null, total: 50, currency: 'EUR', since: '2026-12-01T10:00:00Z', mine: true };
const payment: OrderQuestion = { ...base, kind: 'payment_failed', failedAt: null, linkSentAt: null };
const done: CommerceDone = {
  id: 'd1',
  what: 'approved_order',
  why: 'good_customer',
  params: { orderNumber: '1001', company: 'Acme' },
  entityType: null,
  entityId: null,
  at: '2026-12-30T08:00:00Z',
  canUndo: true,
  undone: false,
};
const show = (screenPart: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{screenPart}</QueryClientProvider>);
const undoName = 'Undo: Let order 1001 of Acme through';

beforeEach(() => {
  env.allowed = true;
  env.toast.success.mockReset();
  env.toast.error.mockReset();
  client.post.mockReset().mockResolvedValue({ data: { id: 'x' } });
});

describe('the first question on a phone', () => {
  it('is answered in place', async () => {
    show(<QuestionCard question={payment} />);
    expect(screen.getByText('The payment of Kim failed. Send a new link?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/questions/q1/answer', { how: 'send_link' });
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Done.'));
  });
});

describe('what was done without asking', () => {
  it('says so when it was nothing', () => {
    show(<DoneSection done={{ count: 0, latest: [] }} />);
    expect(screen.getByText('I have not done anything on my own yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/weldcommerce/done');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('is told with its reason and taken back on a press', async () => {
    show(<DoneSection done={{ count: 1, latest: [done] }} />);
    expect(screen.getByText('I did 1 thing since yesterday')).toBeInTheDocument();
    expect(screen.getByText('They always paid on time')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: undoName }));
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/done/d1/undo', {});
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Taken back.'));
  });

  it('says why it could not be taken back', async () => {
    client.post.mockRejectedValueOnce(new Error('The parcel left already.'));
    show(<DoneSection done={{ count: 1, latest: [done] }} />);
    await userEvent.click(screen.getByRole('button', { name: undoName }));
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('The parcel left already.'));
    expect(env.toast.success).not.toHaveBeenCalled();
  });

  it('has no button for what is taken back or cannot be', () => {
    show(<DoneSection done={{ count: 2, latest: [{ ...done, undone: true }, { ...done, id: 'd2', canUndo: false }] }} />);
    expect(screen.getByText('Undone')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('has no button for someone who may not change orders', () => {
    env.allowed = false;
    show(<DoneSection done={{ count: 1, latest: [done] }} />);
    expect(screen.getByText('Let order 1001 of Acme through')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('what a company may owe, as a picture', () => {
  const question: ApprovalQuestion = {
    ...base,
    kind: 'approval',
    companyId: null,
    companyName: 'Acme',
    reason: 'company_threshold',
    limit: 40,
    open: 60,
    creditLimit: 100,
    invoicesPaid: 0,
    paidEarlyDays: null,
  };

  it('adds this order to what is open', () => {
    show(<LimitPicture question={question} />);
    const amounts = screen.getAllByRole('definition').map((amount) => amount.textContent);
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['May owe you', 'Owes you now', 'With this order']);
    expect(amounts[0]).toContain('100');
    expect(amounts[1]).toContain('60');
    expect(amounts[2]).toContain('110');
  });

  it('is left out without a credit limit', () => {
    show(<LimitPicture question={{ ...question, creditLimit: null }} />);
    expect(screen.queryByRole('term')).not.toBeInTheDocument();
  });
});
