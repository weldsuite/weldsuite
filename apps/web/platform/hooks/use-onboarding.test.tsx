/**
 * The workspace setup's country picker starts on the country the server
 * finds for the connection (`GET /onboarding/country`). A failed lookup must
 * not hold the wizard back with retries: the picker falls back to the
 * browser's guess instead.
 */
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ get }) }) }));

import { useRequestCountry } from './use-onboarding';

function renderCountry(enabled?: boolean) {
  // The library's default retries, so the test shows the hook turns them off.
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useRequestCountry(enabled), { wrapper });
}

describe('useRequestCountry', () => {
  afterEach(() => get.mockReset());

  it('answers the country the server found for the connection', async () => {
    get.mockResolvedValue({ data: { country: 'BE' } });
    const { result } = renderCountry();
    await waitFor(() => expect(result.current.data).toBe('BE'));
    expect(get).toHaveBeenCalledWith('/onboarding/country');
  });

  it("answers null when the server can't tell", async () => {
    get.mockResolvedValue({ data: { country: null } });
    const { result } = renderCountry();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it('asks once and gives up on a failure', async () => {
    get.mockRejectedValue(new Error('offline'));
    const { result } = renderCountry();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(get).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(false);
  });

  it("doesn't ask while it's off", () => {
    const { result } = renderCountry(false);
    expect(get).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
  });
});
