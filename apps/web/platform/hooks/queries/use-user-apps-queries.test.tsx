import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '@weldsuite/api-client';
import { useUserAppOauthClient } from './use-user-apps-queries';

const getMock = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({
    getClient: async () => ({ get: (...args: unknown[]) => getMock(...args) }),
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  // Retries on, as in the app: a 404 must not be retried.
  const client = new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 0 } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useUserAppOauthClient', () => {
  beforeEach(() => {
    getMock.mockReset();
  });

  it('reads an app without an OAuth client as none, asking once', async () => {
    getMock.mockRejectedValue(new ApiError('OAuth client not found', 404));

    const { result } = renderHook(() => useUserAppOauthClient('uapp_1'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledWith('/user-apps/uapp_1/oauth-client');
  });

  it('returns the client when the app has one', async () => {
    getMock.mockResolvedValue({ data: { clientId: 'wac_1', createdAt: '2026-12-20T00:00:00.000Z' } });

    const { result } = renderHook(() => useUserAppOauthClient('uapp_1'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.clientId).toBe('wac_1');
  });

  it('still fails on other errors', async () => {
    getMock.mockRejectedValue(new ApiError('Forbidden', 403));

    const { result } = renderHook(() => useUserAppOauthClient('uapp_1'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
