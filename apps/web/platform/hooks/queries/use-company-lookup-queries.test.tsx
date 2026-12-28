import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get }) }),
}));

import { useCompanyLookup, useKvkAvailable, useKvkDetailsAvailable } from './use-company-lookup-queries';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('company lookup hooks', () => {
  beforeEach(() => get.mockReset());

  it('asks whether KvK is set up with an empty search', async () => {
    get.mockResolvedValue({ data: { available: true, results: [] } });
    const { result } = renderHook(() => useKvkAvailable(), { wrapper });
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    expect(get).toHaveBeenCalledWith('/companies/lookup/kvk?q=');
  });

  it.each([
    [{ available: true, details: true, results: [] }, true],
    [{ available: true, details: false, results: [] }, false],
    // A server from before the setting: no paid calls.
    [{ available: true, results: [] }, false],
  ])('knows whether the paid details are on (%o)', async (data, expected) => {
    get.mockResolvedValue({ data });
    const { result } = renderHook(() => ({ search: useKvkAvailable(), details: useKvkDetailsAvailable() }), { wrapper });
    await waitFor(() => expect(result.current.search).toBe(true));
    expect(result.current.details).toBe(expected);
  });

  it('calls the three lookups on their paths', async () => {
    const { result } = renderHook(() => useCompanyLookup(), { wrapper });

    get.mockResolvedValueOnce({ data: { available: true, results: [] } });
    await result.current.searchKvk('Jansen & Zn');
    expect(get).toHaveBeenLastCalledWith(expect.stringMatching(/^\/companies\/lookup\/kvk\?q=Jansen/));

    const details = { source: 'kvk', name: 'Test BV Donald', sbiActivities: [] };
    get.mockResolvedValueOnce({ data: details });
    expect(await result.current.kvkDetails('68750110')).toMatchObject({ name: 'Test BV Donald' });
    expect(get).toHaveBeenLastCalledWith('/companies/lookup/kvk/68750110');

    get.mockResolvedValueOnce({ data: details });
    await result.current.kvkDetails('69599068', '000038509504');
    expect(get).toHaveBeenLastCalledWith('/companies/lookup/kvk/69599068?branch=000038509504');

    get.mockResolvedValueOnce({ data: { available: true, valid: true, vatNumber: 'BE0123456789', countryCode: 'BE' } });
    expect(await result.current.checkVat('BE0123456789')).toMatchObject({ valid: true });
    expect(get).toHaveBeenLastCalledWith('/companies/lookup/vat?number=BE0123456789');
  });
});
