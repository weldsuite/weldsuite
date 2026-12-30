import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'me' }) }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({ weldchatKeys: { dms: () => ['dms'] } }));

import { useDmLink } from './use-dm-link';

describe('useDmLink', () => {
  it("links to the DM you have by its own address, and to a new one by the person", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['dms'], { data: [{ id: 'ch_ann', otherMembers: [{ userId: 'ann' }] }] });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useDmLink(), { wrapper });
    expect(result.current('ann')).toEqual({ to: '/weldchat/$channelId', params: { channelId: 'ch_ann' } });
    expect(result.current('bob')).toEqual({ to: '/weldchat/dm/$userId', params: { userId: 'bob' } });
  });
});
