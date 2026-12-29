import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { useWaitingDraftAnswers } from './use-draft-answer-queries';

const draftAnswers = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ mailAi: { draftAnswers } }) }));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

describe('useWaitingDraftAnswers', () => {
  it('asks for the mail with a draft waiting, and not when it is off', async () => {
    draftAnswers.mockResolvedValue({ data: [{ messageId: 'msg_1' }] });
    renderHook(() => useWaitingDraftAnswers(false), { wrapper });
    expect(draftAnswers).not.toHaveBeenCalled();
    const { result } = renderHook(() => useWaitingDraftAnswers(true), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([{ messageId: 'msg_1' }]));
  });
});
