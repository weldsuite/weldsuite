import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { OfferIdea, OfferIdeaRow } from '@weldsuite/app-api-client/schemas/commerce-assistant';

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

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('sonner', () => ({ toast: env.toast }));

import { firstPercent } from './offer-idea-view';
import { OfferIdeas } from './offer-ideas';

const bowl: OfferIdeaRow = {
  id: 'o1',
  item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
  reason: 'expires',
  units: 40,
  leftOver: 30,
  until: '2027-01-15',
};
const cup: OfferIdeaRow = { ...bowl, id: 'o2', item: { ...bowl.item, name: 'Red cup' }, reason: 'too_much' };
const idea: OfferIdea = {
  ...bowl,
  currency: 'EUR',
  price: 10,
  cost: null,
  perDay: 1.25,
  neededPerDay: 2,
  earlier: { percent: 15, times: 3, name: 'Spring' },
  options: [
    { code: 'nothing', percent: 0, sold: 10, leftOver: 30, unitPrice: 10, earned: null, best: false },
    { code: 'discount', percent: 20, sold: 30, leftOver: 10, unitPrice: 8, earned: 80, best: true },
    { code: 'discount', percent: 35, sold: 40, leftOver: 0, unitPrice: 6.4, earned: 60, best: false },
  ],
};

let rows: OfferIdeaRow[];
let opened: () => Promise<unknown>;

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <OfferIdeas />
    </QueryClientProvider>,
  );
}
const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));
async function say(words: string) {
  fireEvent.change(await screen.findByRole('textbox', { name: 'Say what you want' }), { target: { value: words } });
  await press('Send');
}

beforeEach(() => {
  env.allowed = true;
  env.toast.success.mockReset();
  env.toast.error.mockReset();
  rows = [bowl, cup];
  opened = async () => ({ data: idea });
  client.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/commerce-assistant/offers') return { data: rows };
    return path.endsWith('/o2') ? { data: { ...idea, ...cup } } : opened();
  });
  client.post.mockReset().mockResolvedValue({ data: { id: 'o1' } });
});

describe('one idea for an offer', () => {
  it('proposes the best discount, else the first, else 10%', () => {
    expect(firstPercent(idea.options)).toBe(20);
    expect(firstPercent(idea.options.map((option) => ({ ...option, best: false })))).toBe(20);
    expect(firstPercent([])).toBe(10);
  });

  it('says what it counts with and how customers see it', async () => {
    show();
    expect(await screen.findByRole('heading', { level: 1, name: 'Sell 40 of Blue bowl before they expire' })).toBeInTheDocument();
    expect(screen.getByText('No cost price known')).toBeInTheDocument();
    expect(screen.getByText('An earlier 15% offer (Spring)')).toBeInTheDocument();
    expect(screen.getByText('sold 3 times as many')).toBeInTheDocument();
    expect(screen.getByText('Good until January 15')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Do nothing/ })).toBeDisabled();
  });

  it('starts the option that was chosen, then shows the next idea', async () => {
    show();
    await press(/^35% off until/);
    expect(screen.getByText('Start 35% off on Blue bowl?')).toBeInTheDocument();
    expect(client.post).not.toHaveBeenCalled();
    await press('Start the offer');
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/offers/o1/start', { percent: 35, until: '2027-01-15' });
    expect(await screen.findByRole('heading', { level: 1, name: 'You have more Red cup than you sell' })).toBeInTheDocument();
    expect(env.toast.success).toHaveBeenCalledWith('The offer is running.');
  });

  it('takes a percentage of one’s own, within reason', async () => {
    show();
    await press('Another percentage');
    const field = screen.getByLabelText('Percentage off');
    fireEvent.change(field, { target: { value: '95' } });
    expect(screen.getByText('Start 20% off on Blue bowl?')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '25' } });
    expect(screen.getByText('Start 25% off on Blue bowl?')).toBeInTheDocument();
    expect(screen.getByText('25% off')).toBeInTheDocument();
    expect(screen.getByText(/7\.50/)).toBeInTheDocument();
    await press('Cancel');
    expect(screen.queryByLabelText('Percentage off')).not.toBeInTheDocument();
    await press('Start the offer');
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/offers/o1/start', { percent: 25, until: '2027-01-15' });
  });

  it('takes a percentage that is said, and starts nothing by it', async () => {
    show();
    for (const words of ['sell them all', '12.5% off', '120% off']) {
      await say(words);
      expect(screen.getByText('Say a percentage, like "20% off".')).toBeInTheDocument();
      expect(screen.getByText('Start 20% off on Blue bowl?')).toBeInTheDocument();
    }
    await say('make it 40 % off');
    expect(screen.getByText('Start 40% off on Blue bowl?')).toBeInTheDocument();
    expect(screen.queryByText('Say a percentage, like "20% off".')).not.toBeInTheDocument();
    expect(client.post).not.toHaveBeenCalled();
  });

  it('puts an idea aside', async () => {
    show();
    await press('Not now');
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/offers/o1/dismiss', {});
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Noted. I will not suggest this now.'));
    expect(await screen.findByRole('heading', { level: 1, name: /Red cup/ })).toBeInTheDocument();
  });

  it('keeps the idea and says why when it is refused', async () => {
    client.post.mockRejectedValue(new Error('There is an offer already.'));
    show();
    await press('Start the offer');
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledTimes(1));
    await press('Not now');
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledTimes(2));
    expect(env.toast.error).toHaveBeenCalledWith('There is an offer already.');
    expect(screen.getByRole('heading', { level: 1, name: /Blue bowl/ })).toBeInTheDocument();
  });

  it('can only be read by someone who may not make offers', async () => {
    env.allowed = false;
    show();
    expect(await screen.findByText('Start 20% off on Blue bowl?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start the offer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('the list of ideas', () => {
  it('opens the one that is pressed, and goes through them', async () => {
    show();
    await press('You have more Red cup than you sell');
    expect(await screen.findByRole('heading', { level: 1, name: /Red cup/ })).toBeInTheDocument();
    await press('Previous');
    expect(await screen.findByRole('heading', { level: 1, name: /Blue bowl/ })).toBeInTheDocument();
  });

  it('says when there are none', async () => {
    rows = [];
    show();
    expect(await screen.findByText('No ideas right now. I look at what sells slowly or is about to expire.')).toBeInTheDocument();
  });

  it('offers to try again when the list cannot be loaded', async () => {
    client.get.mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText('The offers could not be loaded.')).toBeInTheDocument();
    await press(/again|retry/i);
    expect(await screen.findByRole('heading', { level: 1, name: /Blue bowl/ })).toBeInTheDocument();
  });

  it('keeps the list when one idea cannot be loaded', async () => {
    opened = async () => {
      throw new Error('offline');
    };
    show();
    expect(await screen.findByText('The offers could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Red cup/ })).toBeInTheDocument();
    opened = async () => ({ data: idea });
    await press(/again|retry/i);
    expect(await screen.findByRole('heading', { level: 1, name: /Blue bowl/ })).toBeInTheDocument();
  });
});
