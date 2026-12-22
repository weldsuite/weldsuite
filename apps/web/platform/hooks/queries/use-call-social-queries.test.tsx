import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({ put: vi.fn(), list: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ put: mocks.put }) }),
  useAppApi: () => ({ social: { team: { list: mocks.list } } }),
}));

import { useLinkVoipCall } from './use-voip-calls-queries';
import { useSocialTeam } from './use-social-queries';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe('useLinkVoipCall', () => {
  it('puts the link on the call and refreshes the call lists', async () => {
    mocks.put.mockResolvedValue({ data: {} });
    const { client, wrapper } = setup();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useLinkVoipCall(), { wrapper });
    await act(() => result.current.mutateAsync({ callId: 'call_1', contactId: 'per_1' }));
    expect(mocks.put).toHaveBeenCalledWith('/calls/call_1', { contactId: 'per_1' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['crm', 'voip-calls'] });
  });
});

describe('useSocialTeam', () => {
  it('asks for the largest page, so the invite picker knows who is in the team', async () => {
    mocks.list.mockResolvedValue({ data: [] });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSocialTeam(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.list).toHaveBeenCalledWith({ limit: 100 });
  });
});
