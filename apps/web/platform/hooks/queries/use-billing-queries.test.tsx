import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: mocks.get, post: mocks.post }) }),
}));
vi.mock('@/hooks/use-workspace-url', () => ({ useWorkspaceUrl: () => (path: string) => path }));

import {
  billingKeys,
  useBillingCheckoutStatus,
  useBillingVat,
  useRefreshBillingVat,
  useSendFreeCode, useStartFreePlan,
  useStartTrial,
  useSubscription,
} from './use-billing-queries';

function wrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const VAT = {
  missing: [],
  country: 'BE',
  vatNumber: 'BE0123456789',
  vatNumberStatus: 'valid',
  vat: { treatment: 'reverse_charge', rateBps: 0, country: 'BE' },
};

describe('useBillingVat', () => {
  it('reads GET /billing/vat', async () => {
    mocks.get.mockResolvedValue({ data: VAT });
    const client = new QueryClient();
    const { result } = renderHook(() => useBillingVat(), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.data).toEqual(VAT));
    expect(mocks.get).toHaveBeenCalledWith('/billing/vat');
  });

  it('asks about the details as typed: the country, and the VAT number only when there is one', async () => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ data: VAT });
    const client = new QueryClient();
    renderHook(() => useBillingVat(true, { country: 'BE', vatNumber: 'BE0123456789' }), { wrapper: wrapper(client) });
    renderHook(() => useBillingVat(true, { country: 'NL', vatNumber: '' }), { wrapper: wrapper(client) });

    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    expect(mocks.get).toHaveBeenCalledWith('/billing/vat?country=BE&vatNumber=BE0123456789');
    expect(mocks.get).toHaveBeenCalledWith('/billing/vat?country=NL');
  });

  it('asks nothing while disabled (Global has no such route)', () => {
    mocks.get.mockReset();
    const client = new QueryClient();
    renderHook(() => useBillingVat(false), { wrapper: wrapper(client) });
    expect(mocks.get).not.toHaveBeenCalled();
  });
});

describe('useRefreshBillingVat', () => {
  it('marks the VAT answer stale', async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRefreshBillingVat(), { wrapper: wrapper(client) });

    act(() => result.current());

    expect(invalidate).toHaveBeenCalledWith({ queryKey: billingKeys.vat() });
  });
});

describe('useStartTrial', () => {
  it('posts the plan, seats and cycle to POST /billing/trial and answers the checkout', async () => {
    mocks.post.mockResolvedValue({ data: { url: 'https://www.mollie.com/checkout/tr_1' } });
    const client = new QueryClient();
    const { result } = renderHook(() => useStartTrial(), { wrapper: wrapper(client) });

    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ planId: 'plan_business', seats: 3, cycle: 'monthly', method: 'card' });
    });

    expect(mocks.post).toHaveBeenCalledWith('/billing/trial', { planId: 'plan_business', seats: 3, cycle: 'monthly', method: 'card' });
    expect(answer).toEqual({ url: 'https://www.mollie.com/checkout/tr_1' });
  });
});

describe('useStartFreePlan', () => {
  it('asks for the code of a number', async () => {
    mocks.post.mockResolvedValue({ data: { sent: true } });
    const { result } = renderHook(() => useSendFreeCode(), { wrapper: wrapper(new QueryClient()) });
    await act(async () => {
      await result.current.mutateAsync({ number: '06 12345678', country: 'NL' });
    });
    expect(mocks.post).toHaveBeenCalledWith('/billing/free/code', { number: '06 12345678', country: 'NL' });
  });

  it('posts to POST /billing/free and reads the billing state again', async () => {
    mocks.post.mockResolvedValue({ data: { planId: 'plan_free' } });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useStartFreePlan(), { wrapper: wrapper(client) });

    await act(async () => {
      await result.current.mutateAsync(undefined);
    });

    expect(mocks.post).toHaveBeenCalledWith('/billing/free', {});
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing'] });
  });
});

describe('useBillingCheckoutStatus', () => {
  it('asks nothing without a checkout', () => {
    mocks.get.mockReset();
    const client = new QueryClient();
    const { result } = renderHook(() => useBillingCheckoutStatus(null), { wrapper: wrapper(client) });

    expect(mocks.get).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });

  it('reads how the checkout ended', async () => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ data: { id: 'bpy_1', status: 'paid', purpose: 'trial' } });
    const client = new QueryClient();
    const { result } = renderHook(() => useBillingCheckoutStatus('bpy_1'), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.data).toEqual({ id: 'bpy_1', status: 'paid', purpose: 'trial' }));
    expect(mocks.get).toHaveBeenCalledWith('/billing/checkout/bpy_1');
  });

  it('answers null when the server sends no checkout', async () => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({});
    const client = new QueryClient();
    const { result } = renderHook(() => useBillingCheckoutStatus('bpy_2'), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });
});

describe('useSubscription', () => {
  it('unwraps GET /billing/subscription and polls only when asked to', async () => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ data: { id: 'sub_1', trialAvailable: true } });
    const client = new QueryClient();
    const { result } = renderHook(() => useSubscription({ refetchInterval: false }), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.data).toEqual({ id: 'sub_1', trialAvailable: true }));
    expect(mocks.get).toHaveBeenCalledWith('/billing/subscription');
    expect(client.getQueryCache().find({ queryKey: billingKeys.subscription() })?.options).toMatchObject({
      refetchInterval: false,
    });
  });
});
