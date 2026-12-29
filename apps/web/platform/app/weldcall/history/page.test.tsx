import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ get: vi.fn(), setPhoneNumbers: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => {
  const client = { get: mocks.get };
  return { useAppApiClient: () => ({ getClient: () => Promise.resolve(client) }) };
});
vi.mock('@/contexts/call-context', () => {
  const setVoipConfigured = vi.fn();
  return { useCall: () => ({ setPhoneNumbers: mocks.setPhoneNumbers, setVoipConfigured }) };
});
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../skeletons', () => ({ CallHistorySkeleton: () => <p>loading</p> }));
vi.mock('../call-history-list', () => ({
  CallHistoryList: (props: {
    calls: Array<{ id: string }>;
    hasMore: boolean;
    onLoadMore?: () => void;
    onSearchChange: (query: string) => void;
  }) => (
    <div>
      {props.calls.map((call) => <p key={call.id}>{call.id}</p>)}
      {props.hasMore && <button type="button" onClick={props.onLoadMore}>more</button>}
      <input aria-label="search" onChange={(e) => props.onSearchChange(e.target.value)} />
    </div>
  ),
}));

import CallHistoryPage from './page';
import { WeldCallGate } from '../components/weldcall-gate';

/** Two pages of calls; `numbers` answers the phone numbers. */
function answer(numbers: () => Promise<unknown>) {
  mocks.get.mockImplementation((path: string) => {
    if (path.startsWith('/call-intelligence/phone-numbers')) return numbers();
    const second = path.includes('cursor=call_1');
    return Promise.resolve({
      data: [{ id: second ? 'call_2' : 'call_1' }],
      pagination: { totalCount: 2, hasMore: !second, cursor: second ? null : 'call_1' },
    });
  });
}

function show(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

const numberRequests = () => mocks.get.mock.calls.filter(([path]) => String(path).includes('phone-numbers')).length;

beforeEach(() => {
  mocks.get.mockReset();
  mocks.setPhoneNumbers.mockReset();
});

afterEach(cleanup);

describe('Call history', () => {
  it('loads the next page of calls', async () => {
    answer(() => Promise.resolve({ data: [] }));
    show(<CallHistoryPage />);
    fireEvent.click(await screen.findByText('more'));
    expect(await screen.findByText('call_2')).toBeTruthy();
    expect(screen.getByText('call_1')).toBeTruthy();
    expect(screen.queryByText('more')).toBeNull();
  });

  it('searches on the server, for the number without its spaces', async () => {
    answer(() => Promise.resolve({ data: [] }));
    show(<CallHistoryPage />);
    fireEvent.change(await screen.findByLabelText('search'), { target: { value: '+31 6 1248' } });
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/calls?search=%2B3161248&limit=50'));
  });

  it('shows the calls when the phone numbers cannot be loaded, and asks for those once', async () => {
    answer(() => Promise.reject(new Error('unavailable')));
    show(<CallHistoryPage />);
    expect(await screen.findByText('call_1')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    // All numbers, and the active ones.
    expect(numberRequests()).toBe(2);
  });

  it('offers a retry when the calls cannot be loaded', async () => {
    mocks.get.mockRejectedValue(new Error('unavailable'));
    show(<CallHistoryPage />);
    const retry = await screen.findByRole('button');
    answer(() => Promise.resolve({ data: [] }));
    fireEvent.click(retry);
    expect(await screen.findByText('call_1')).toBeTruthy();
  });
});

describe('WeldCallGate', () => {
  it('opens when the numbers fail, and stays open when they are asked for again', async () => {
    answer(() => Promise.reject(new Error('unavailable')));
    // A page that uses the numbers itself: mounting it restarts the failed request.
    show(<WeldCallGate fallback={<p>waiting</p>}><CallHistoryPage /></WeldCallGate>);
    expect(screen.getByText('waiting')).toBeTruthy();
    expect(await screen.findByText('call_1')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('waiting')).toBeNull();
    expect(numberRequests()).toBeLessThanOrEqual(4);
  });
});
