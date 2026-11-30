import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  externalWebhookKeys,
  useCreateExternalWebhook,
  useDeleteExternalWebhook,
  useRotateExternalWebhookSecret,
  useUpdateExternalWebhook,
} from './use-external-webhook-queries';

const client = vi.hoisted(() => ({
  post: vi.fn(async () => ({ data: { id: 'ewh_1', secret: 'whsec_test' } })),
  patch: vi.fn(async () => ({ data: { id: 'ewh_1' } })),
  delete: vi.fn(async () => undefined),
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => client }),
}));

/** A client holding a webhook list (key restored from the persisted cache) and a detail. */
function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['external-webhooks', 'list', null], { data: [] });
  qc.setQueryData(externalWebhookKeys.detail('ewh_1'), { data: { id: 'ewh_1' } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const invalidated = () => ({
    list: qc.getQueryState(['external-webhooks', 'list', null])?.isInvalidated,
    detail: qc.getQueryState(externalWebhookKeys.detail('ewh_1'))?.isInvalidated,
  });
  return { wrapper, invalidated };
}

describe('webhook mutations refresh the list', () => {
  it('create invalidates every webhook list', async () => {
    const { wrapper, invalidated } = setup();
    const { result } = renderHook(() => useCreateExternalWebhook(), { wrapper });
    await act(() => result.current.mutateAsync({ name: 'E2E', url: 'https://example.com/hook', events: [] }));
    expect(invalidated().list).toBe(true);
  });

  it('update invalidates the lists and the webhook itself', async () => {
    const { wrapper, invalidated } = setup();
    const { result } = renderHook(() => useUpdateExternalWebhook(), { wrapper });
    await act(() => result.current.mutateAsync({ id: 'ewh_1', data: { name: 'Renamed' } }));
    expect(invalidated()).toEqual({ list: true, detail: true });
  });

  it('delete invalidates every webhook list', async () => {
    const { wrapper, invalidated } = setup();
    const { result } = renderHook(() => useDeleteExternalWebhook(), { wrapper });
    await act(() => result.current.mutateAsync('ewh_1'));
    expect(invalidated().list).toBe(true);
  });

  it('rotating the secret invalidates the lists and the webhook itself', async () => {
    const { wrapper, invalidated } = setup();
    const { result } = renderHook(() => useRotateExternalWebhookSecret(), { wrapper });
    await act(() => result.current.mutateAsync('ewh_1'));
    expect(invalidated()).toEqual({ list: true, detail: true });
  });
});
