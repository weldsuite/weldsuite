/** Counting: starting one, counting line by line without a hint, and what is said about it afterwards. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { CountIdeas, CountRound } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  search: '',
  push: vi.fn(),
  api: { countIdeas: vi.fn(), startCount: vi.fn(), count: vi.fn(), countLine: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useSearchParams: () => new URLSearchParams(env.search),
  useRouter: () => ({ push: env.push }),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: env.api }) }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import CountsPage from './page';
import { pushDigit } from './keypad';

const ideas: CountIdeas = {
  open: [{ id: 'cnt_9', countNumber: 'CC-9', lines: 8, counted: 3 }],
  bins: [
    { locationId: 'bin_1', code: 'A-01', products: 1, lastCountedOn: null },
    { locationId: 'bin_2', code: 'A-02', products: 3, lastCountedOn: '2026-10-05' },
  ],
};

function line(id: string, name: string, over: Partial<CountRound['lines'][number]> = {}): CountRound['lines'][number] {
  return { id, locationCode: 'A-01', item: { productId: id, variantId: null, name, sku: `SKU-${id}`, imageUrl: null, barcode: `87${id}` }, lotNumber: null, counted: null, ...over };
}

async function openCount(...lines: CountRound['lines']) {
  env.search = 'count=cnt_1';
  env.api.count.mockResolvedValue({ data: { id: 'cnt_1', countNumber: 'CC-1', warehouseName: 'Main', lines } });
  renderWithProviders(<CountsPage />);
  await screen.findByRole('progressbar');
  return userEvent.setup();
}

const field = () => screen.getByRole('textbox', { name: 'Counted number' });

beforeEach(() => {
  env.denied = new Set();
  env.search = '';
  env.push.mockReset();
  Object.values(env.api).forEach((call) => call.mockReset());
  env.api.countIdeas.mockResolvedValue({ data: ideas });
  env.api.startCount.mockResolvedValue({ data: { id: 'cnt_1', countNumber: 'CC-1', warehouseName: null, lines: [] } });
  toast.error.mockReset();
});

describe('what to count', () => {
  it('goes on with an open count, or starts one bin', async () => {
    renderWithProviders(<CountsPage />);
    expect(await screen.findByText('CC-9: 3 of 8 counted')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/weldstash/counts?count=cnt_9');
    expect(screen.getByText(/^1 product · Never counted$/)).toBeInTheDocument();
    expect(screen.getByText(/^3 products · Last counted October 5$/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Count this bin: A-02' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldstash/counts?count=cnt_1'));
    expect(env.api.startCount).toHaveBeenCalledWith({ locationIds: ['bin_2'] });
  });

  it('starts all of them at once', async () => {
    renderWithProviders(<CountsPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Count these 2 bins' }));
    await waitFor(() => expect(env.api.startCount).toHaveBeenCalledWith({ locationIds: ['bin_1', 'bin_2'] }));
  });

  it('says why a count did not start, and stays', async () => {
    env.api.startCount.mockRejectedValue(new Error('The bin is locked'));
    renderWithProviders(<CountsPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Count this bin: A-01' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not start the count', { description: 'The bin is locked' }));
    expect(env.push).not.toHaveBeenCalled();
  });

  it('starts nothing for a person who may only look', async () => {
    env.denied = new Set(['inventory:update']);
    renderWithProviders(<CountsPage />);
    expect(await screen.findByText('Bin A-01')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Count/ })).not.toBeInTheDocument();
  });

  it('says when there is nothing to count', async () => {
    env.api.countIdeas.mockResolvedValue({ data: { open: [], bins: [] } });
    renderWithProviders(<CountsPage />);
    expect(await screen.findByText('Nothing to count now')).toBeInTheDocument();
  });

  it('has no "all" button for one bin', async () => {
    env.api.countIdeas.mockResolvedValue({ data: { open: [], bins: ideas.bins.slice(0, 1) } });
    renderWithProviders(<CountsPage />);
    expect(await screen.findByRole('button', { name: 'Count this bin: A-01' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Open counts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Count this bin' })).not.toBeInTheDocument();
  });
});

describe('counting', () => {
  it('goes from line to line and sums up what came out', async () => {
    const outcomes = ['right', 'booked', 'question'];
    env.api.countLine.mockImplementation(async (_id: string, lineId: string, input: { counted: number }) => ({ data: { id: lineId, counted: input.counted, outcome: outcomes.shift() } }));
    const user = await openCount(line('1', 'Slate mug', { lotNumber: 'L7' }), line('2', 'Blue bowl', { locationCode: null }), line('3', 'Tray'));
    expect(screen.getByText('Bin 1 of 3')).toBeInTheDocument();
    expect(screen.getByText('SKU-1 · Lot L7')).toBeInTheDocument();

    await user.type(field(), '12{Enter}');
    expect(await screen.findByText('Exactly right.')).toBeInTheDocument();
    expect(env.api.countLine).toHaveBeenCalledWith('cnt_1', '1', { counted: 12 });
    expect(screen.getByText('Blue bowl')).toBeInTheDocument();
    expect(screen.getByText('no bin')).toBeInTheDocument();
    expect(field()).toHaveValue('');

    await user.type(field(), '0{Enter}');
    expect(await screen.findByText('A small difference. I booked it.')).toBeInTheDocument();
    expect(env.api.countLine).toHaveBeenLastCalledWith('cnt_1', '2', { counted: 0 });

    await user.type(field(), '4{Enter}');
    expect(await screen.findByText('1 as expected, 1 booked, 1 for your questions.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the questions' })).toHaveAttribute('href', '/weldstash/questions');
    expect(screen.getByRole('link', { name: 'Count more' })).toHaveAttribute('href', '/weldstash/counts');
  });

  it('jumps to the product that is scanned, and starts its number afresh', async () => {
    const user = await openCount(line('1', 'Slate mug'), line('2', 'Blue bowl'));
    await user.type(field(), '5');
    await user.type(screen.getByRole('textbox', { name: 'Or scan the product to jump to it' }), 'sku-2{Enter}');
    expect(screen.getByText('Blue bowl')).toBeInTheDocument();
    expect(field()).toHaveValue('');
    await user.type(screen.getByRole('textbox', { name: 'Or scan the product to jump to it' }), 'nope{Enter}');
    expect(toast.error).toHaveBeenCalledWith('That is not this product or this bin.');
    expect(screen.getByText('Blue bowl')).toBeInTheDocument();
  });

  it('keeps the number when it was not saved', async () => {
    env.api.countLine.mockRejectedValue(new Error('offline'));
    const user = await openCount(line('1', 'Slate mug'));
    await user.type(field(), '7{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not save the count', { description: 'offline' }));
    expect(field()).toHaveValue('7');
  });

  it('works with the pad: digits, erasing and nothing sent while it is empty', async () => {
    const user = await openCount(line('1', 'Slate mug'));
    expect(screen.getByRole('button', { name: 'That is the count' })).toBeDisabled();
    await user.type(field(), '{Enter}');
    expect(env.api.countLine).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '4' }));
    await user.click(screen.getByRole('button', { name: '0' }));
    expect(field()).toHaveValue('40');
    await user.click(screen.getByRole('button', { name: 'Erase' }));
    expect(field()).toHaveValue('4');
    // Only digits, and no more than a million.
    await user.type(field(), 'a5');
    expect(field()).toHaveValue('45');
    await user.type(field(), '99999999');
    expect(field()).toHaveValue('459999');
  });

  it('shows a finished count, without numbers it does not know', async () => {
    await openCount(line('1', 'Slate mug', { counted: 12 }));
    expect(screen.getByRole('heading', { name: 'Counted' })).toBeInTheDocument();
    expect(screen.queryByText(/as expected/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See the questions' })).not.toBeInTheDocument();
  });

  it('gives no pad to a person who may only look', async () => {
    env.denied = new Set(['inventory:update']);
    await openCount(line('1', 'Slate mug'));
    expect(screen.getByText('Slate mug')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'That is the count' })).not.toBeInTheDocument();
  });
});

describe('pushDigit', () => {
  it('drops a leading zero and stops at a million', () => {
    expect(pushDigit('0', '7')).toBe('7');
    expect(pushDigit('', '0')).toBe('0');
    expect(pushDigit('100000', '0')).toBe('1000000');
    expect(pushDigit('100000', '1')).toBe('100000');
  });
});
