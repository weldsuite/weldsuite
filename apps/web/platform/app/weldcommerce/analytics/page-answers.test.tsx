import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CommerceAnswer } from '@weldsuite/app-api-client/schemas/commerce-assistant';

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
const env = vi.hoisted(() => ({ search: '', allowed: true, ai: true, replace: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => (await import('../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({
  Link: (await import('../test/setup')).LinkStub,
  useRouter: () => ({ replace: env.replace }),
  useSearchParams: () => new URLSearchParams(env.search),
}));
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }) };
});
vi.mock('@/lib/edition', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/edition')>()), isFeatureAvailable: () => env.ai }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/app-assistant/composer', () => ({
  AssistantComposer: ({ onSubmit }: { onSubmit: (text: string) => void }) => (
    <button type="button" onClick={() => onSubmit('What sold best?')}>
      ask it
    </button>
  ),
}));

import CommerceAnalyticsPage, { headlineOf } from './page';

const answer: CommerceAnswer = {
  analysis: 'per_channel',
  finding: 'channel',
  params: { channel: 'Web', share: 62.4 },
  chart: null,
  figures: [],
  rows: [{ id: 'ch_1', name: 'Web', detail: null, marked: true, values: [12, 1200, 62.4] }],
  explanation: null,
  next: [],
};

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CommerceAnalyticsPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  env.search = '';
  env.allowed = true;
  env.ai = true;
  env.replace.mockReset();
  client.post.mockReset().mockResolvedValue({ data: answer });
});

describe('answers about the shop', () => {
  it('shows the numbers without words, which cost credits, until something is asked', async () => {
    show();
    expect(await screen.findByRole('heading', { level: 1, name: 'Web brought in the most, 62% of the total.' })).toBeInTheDocument();
    expect(client.post).toHaveBeenLastCalledWith('/commerce-assistant/ask', { analysis: 'last_week' });
    await userEvent.click(screen.getByRole('button', { name: 'ask it' }));
    expect(client.post).toHaveBeenLastCalledWith('/commerce-assistant/ask', { question: 'What sold best?', locale: 'en' });
    expect(await screen.findByText('What sold best?')).toBeInTheDocument();
  });

  it('explains the analysis a link asks for', async () => {
    env.search = 'ask=margins';
    show();
    await screen.findByRole('heading', { level: 1 });
    expect(client.post).toHaveBeenLastCalledWith('/commerce-assistant/ask', { analysis: 'margins', locale: 'en' });
  });

  it('writes each column in its own unit', async () => {
    show();
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Channel', 'Orders', 'Sales', 'Share']);
    const cells = within(table).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(expect.arrayContaining(['12', expect.stringMatching(/1,200/), '62%']));
  });

  it('writes out a day, and a dash for what is not known', async () => {
    client.post.mockResolvedValue({
      data: { ...answer, analysis: 'last_week', finding: 'higher', params: { difference: 80, currency: 'EUR' }, rows: [{ id: 'd', name: '2026-12-24', detail: null, marked: false, values: [3, null] }] },
    });
    show();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('December 24')).toBeInTheDocument();
    expect(within(table).getByText('—')).toBeInTheDocument();
  });

  it('leaves the table out when the rows have another shape', async () => {
    client.post.mockResolvedValue({ data: { ...answer, rows: [{ ...answer.rows[0], values: [1] }] } });
    show();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says a difference without a minus sign, and leaves out what is not known', () => {
    const copy = { findings: { lower: '{difference} lower than {channel}' } } as unknown as Parameters<typeof headlineOf>[1];
    const text = headlineOf({ ...answer, finding: 'lower', params: { difference: -120, channel: null } }, copy);
    expect(text).toMatch(/120/);
    expect(text).not.toMatch(/-|null/);
  });

  it('offers the other questions and tells why there is no field without AI', async () => {
    env.ai = false;
    show();
    expect(await screen.findByText('Free questions are not switched on here. Pick one of these.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ask it' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'What do I earn per channel?' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'How was last week?' }));
    expect(env.replace).toHaveBeenCalledWith('/weldcommerce/analytics?ask=last_week');
  });

  it('says why it could not answer and tries again', async () => {
    client.post.mockRejectedValueOnce(new Error('No credits left.'));
    show();
    expect(await screen.findByText('No credits left.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(await screen.findByRole('heading', { level: 1, name: /Web brought in the most/ })).toBeInTheDocument();
  });

  it('asks nothing without permission', () => {
    env.allowed = false;
    show();
    expect(screen.getByText('You do not have access to this.')).toBeInTheDocument();
    expect(client.post).not.toHaveBeenCalled();
  });
});
