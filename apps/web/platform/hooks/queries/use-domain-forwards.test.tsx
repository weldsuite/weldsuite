/** The hooks behind a domain's Forwarding tab, down to the requests they send. */

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createDomainForwardsApi } from '@weldsuite/core-api-client/domains/domain-forwards';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ domainForwards: createDomainForwardsApi(http as never) }),
  useAppApiClient: () => ({ getClient: async () => http }),
}));

import {
  hostKeys,
  useCreateDomainForward,
  useDeleteDomainForward,
  useDomainForwardingAvailable,
  useDomainForwards,
  useRefreshDomainForward,
  useUpdateDomainForward,
} from './use-host-queries';

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const method of Object.values(http)) method.mockReset().mockResolvedValue({ data: {} });
});

describe('useDomainForwardingAvailable', () => {
  it('is false until the install says it forwards domains', async () => {
    http.get.mockResolvedValue({ data: { available: true } });
    const { result } = renderHook(() => useDomainForwardingAvailable(), { wrapper });
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    expect(http.get).toHaveBeenCalledWith('/domain-forwards/config');
  });

  it('stays false when the request is refused', async () => {
    http.get.mockRejectedValue(new Error('Forbidden'));
    const { result } = renderHook(() => useDomainForwardingAvailable(), { wrapper });
    await waitFor(() => expect(client.getQueryState(hostKeys.domainForwardsConfig())?.status).toBe('error'));
    expect(result.current).toBe(false);
  });
});

describe('useDomainForwards', () => {
  it("reads the domain's forwards", async () => {
    http.get.mockResolvedValue({ data: [{ id: 'fwd_1', status: 'active' }] });
    const { result } = renderHook(() => useDomainForwards('dom_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([{ id: 'fwd_1', status: 'active' }]));
    expect(http.get).toHaveBeenCalledWith('/domain-forwards?domainId=dom_1');
  });

  it('asks nothing while it is off', () => {
    renderHook(() => useDomainForwards('dom_1', false), { wrapper });
    expect(http.get).not.toHaveBeenCalled();
  });
});

describe('changing a forward', () => {
  const forward = {
    hostname: 'old.nl',
    includeWww: true,
    targetUrl: 'https://new.nl',
    statusCode: 301 as const,
    keepPath: true,
  };

  it.each([
    ['create', useCreateDomainForward, forward, () => http.post, ['/domain-forwards', { ...forward, domainId: 'dom_1' }]],
    ['update', useUpdateDomainForward, { id: 'fwd_1', data: { statusCode: 302 } }, () => http.patch, ['/domain-forwards/fwd_1', { statusCode: 302 }]],
    ['refresh', useRefreshDomainForward, { id: 'fwd_1', replaceRecords: true }, () => http.post, ['/domain-forwards/fwd_1/refresh', { replaceRecords: true }]],
    ['delete', useDeleteDomainForward, 'fwd_1', () => http.delete, ['/domain-forwards/fwd_1']],
  ])('%s sends the request and refetches the forwards, DNS records and certificates', async (_name, useChange, input, method, sent) => {
    client.setQueryData(hostKeys.domainForwards('dom_1'), []);
    client.setQueryData(hostKeys.dnsRecords('dom_1'), []);
    client.setQueryData(hostKeys.domainCertificates('dom_1'), []);
    const { result } = renderHook(() => useChange('dom_1'), { wrapper });

    await act(() => result.current.mutateAsync(input as never));

    expect(method()).toHaveBeenCalledWith(...sent);
    expect(client.getQueryState(hostKeys.domainForwards('dom_1'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(hostKeys.dnsRecords('dom_1'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(hostKeys.domainCertificates('dom_1'))?.isInvalidated).toBe(true);
  });

  it('refetches after a refusal too', async () => {
    http.post.mockRejectedValue(new Error('Records in the way'));
    client.setQueryData(hostKeys.domainForwards('dom_1'), []);
    const { result } = renderHook(() => useCreateDomainForward('dom_1'), { wrapper });
    await expect(act(() => result.current.mutateAsync(forward as never))).rejects.toThrow('Records in the way');
    expect(client.getQueryState(hostKeys.domainForwards('dom_1'))?.isInvalidated).toBe(true);
  });
});
