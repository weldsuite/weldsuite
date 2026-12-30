import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale } from '@/lib/i18n';
import { useAssistantIdea } from './use-weldbooks-assistant-queries';

const think = vi.hoisted(() => vi.fn());
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isFeatureAvailable: () => true }));
vi.mock('@/lib/api/domains/weldbooks-assistant', async (original) => ({
  ...(await original<object>()),
  assistantApi: { think },
}));

describe('useAssistantIdea', () => {
  const before = getLocale();
  afterEach(() => {
    setLocale(before);
    think.mockReset();
  });

  it('asks nothing while no payment is chosen', () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useAssistantIdea(null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(think).not.toHaveBeenCalled();
  });

  it('asks again in another language and leaves nothing in the browser', async () => {
    think.mockImplementation(async () => ({ data: { why: getLocale() } }));
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

    setLocale('en');
    const { result, rerender } = renderHook(() => useAssistantIdea('btx_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ why: 'en' }));
    setLocale('nl');
    rerender();
    await waitFor(() => expect(result.current.data).toEqual({ why: 'nl' }));

    expect(think).toHaveBeenCalledTimes(2);
    expect(client.getQueryCache().getAll().every((query) => query.meta?.persist === false)).toBe(true);
  });
});
