import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { preferencesKey, type UserPreferences } from './use-settings-queries';
import { useSidebarAppOrder } from './use-ui-preference';

const getMock = vi.fn();
const putMock = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({
    getClient: async () => ({
      get: (...args: unknown[]) => getMock(...args),
      put: (...args: unknown[]) => putMock(...args),
    }),
  }),
}));

function prefs(sidebarAppOrder?: string[]): UserPreferences {
  return {
    theme: 'system',
    fontSize: 16,
    language: 'en',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '24h',
    timezone: 'Europe/Amsterdam',
    uiPreferences: sidebarAppOrder ? { sidebarAppOrder } : {},
  };
}

function setup(cached?: UserPreferences) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // What the browser cache restores before the first fetch.
  if (cached) client.setQueryData(preferencesKey, cached);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(() => useSidebarAppOrder(), { wrapper }) };
}

/** A GET the test answers when it wants to. */
function pendingGet() {
  let answer: (prefs: UserPreferences) => void = () => {};
  getMock.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = (p) => resolve({ data: p });
      }),
  );
  return (p: UserPreferences) => answer(p);
}

describe('useSidebarAppOrder', () => {
  beforeEach(() => {
    getMock.mockReset();
    putMock.mockReset();
    putMock.mockResolvedValue({ data: prefs() });
  });

  it('has no order and nothing loaded before the preferences arrive', () => {
    pendingGet();
    const { result } = setup();

    expect(result.current).toMatchObject({ order: null, isLoaded: false, isFromServer: false });
  });

  it('shows the cached order at once, but only calls the server’s copy from the server', async () => {
    const answer = pendingGet();
    const { result } = setup(prefs(['weldmail', 'weldcrm']));

    expect(result.current).toMatchObject({ order: ['weldmail', 'weldcrm'], isLoaded: true, isFromServer: false });

    // Dragged on another device since this browser cached it.
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(result.current.isFromServer).toBe(false);
    await act(async () => answer(prefs(['weldagent', 'weldmail', 'weldcrm'])));
    await waitFor(() => expect(result.current.isFromServer).toBe(true));
    expect(result.current.order).toEqual(['weldagent', 'weldmail', 'weldcrm']);
  });

  it('keeps the cached order but not as the server’s copy when the fetch fails', async () => {
    getMock.mockRejectedValue(new Error('offline'));
    const { client, result } = setup(prefs(['weldmail', 'weldcrm']));

    await waitFor(() => expect(client.getQueryState(preferencesKey)?.status).toBe('error'));
    expect(result.current).toMatchObject({ order: ['weldmail', 'weldcrm'], isLoaded: true, isFromServer: false });
  });

  it('reports a user who never reordered as an empty order from the server', async () => {
    getMock.mockResolvedValue({ data: prefs() });
    const { result } = setup();

    await waitFor(() => expect(result.current.isFromServer).toBe(true));
    expect(result.current.order).toBeNull();
  });

  it('saves the order as the sidebarAppOrder preference', async () => {
    getMock.mockResolvedValue({ data: prefs() });
    const { result } = setup();
    await waitFor(() => expect(result.current.isFromServer).toBe(true));

    act(() => result.current.setOrder(['weldcrm', 'weldagent']));

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith('/user-preferences', {
        uiPreferences: { sidebarAppOrder: ['weldcrm', 'weldagent'] },
      }),
    );
  });
});
