import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useMintVoipCallRecordingLink, useVoipCallRecordingLink } from './use-voip-calls-queries';

const postMock = vi.fn();

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({
    getClient: async () => ({ post: (...args: unknown[]) => postMock(...args) }),
  }),
}));

const LINK = {
  url: 'https://api.test.weldsuite.eu/public/call-recordings/tok',
  expiresAt: '2026-12-18T12:00:00Z',
};

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe('call recording links', () => {
  beforeEach(() => {
    postMock.mockReset();
    postMock.mockResolvedValue({ data: LINK });
  });

  it('mints a new link for the call', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useMintVoipCallRecordingLink(), { wrapper });
    await expect(result.current('call_1')).resolves.toEqual(LINK);
    expect(postMock).toHaveBeenCalledWith('/calls/call_1/recording/access', {});
  });

  it('asks for a link once the page knows the call has a recording, and keeps it out of the persisted cache', async () => {
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useVoipCallRecordingLink('call_1', true), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(LINK));
    expect(postMock).toHaveBeenCalledTimes(1);
    const query = client.getQueryCache().getAll()[0];
    expect(query?.meta).toEqual({ persist: false });
  });

  it('asks for nothing when the call has no recording or no id', () => {
    const { wrapper } = setup();
    renderHook(() => useVoipCallRecordingLink('call_1', false), { wrapper });
    renderHook(() => useVoipCallRecordingLink('', true), { wrapper });
    expect(postMock).not.toHaveBeenCalled();
  });
});
