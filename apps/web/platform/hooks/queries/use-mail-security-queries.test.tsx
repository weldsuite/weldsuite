import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({
  mailSecurity: { settings: vi.fn(), updateSettings: vi.fn() },
  mailMessages: { reportPhishing: vi.fn() },
}));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));

import { mailKeys } from './mail-keys';
import { useMailSecuritySettings, useReportPhishing, useUpdateMailSecuritySettings } from './use-mail-security-queries';

let client: QueryClient;

function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  api.mailSecurity.settings.mockResolvedValue({ data: { phishingProtection: 'standard' } });
  api.mailSecurity.updateSettings.mockResolvedValue({ data: { phishingProtection: 'strict' } });
  api.mailMessages.reportPhishing.mockResolvedValue({ data: { id: 'msg_1', blockedSender: 'a@b.test' } });
});

describe('mail security hooks', () => {
  it('shows a saved level without loading it again', async () => {
    const { result } = renderHook(() => ({ settings: useMailSecuritySettings(), update: useUpdateMailSecuritySettings() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.settings.data).toEqual({ phishingProtection: 'standard' }));
    await act(() => result.current.update.mutateAsync({ phishingProtection: 'strict' }));
    await waitFor(() => expect(result.current.settings.data).toEqual({ phishingProtection: 'strict' }));
    expect(api.mailSecurity.settings).toHaveBeenCalledTimes(1);
  });

  it('refreshes the mail after a report and tells who was blocked', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useReportPhishing(), { wrapper });
    const report = await act(() => result.current.mutateAsync('msg_1'));
    expect(report).toEqual({ id: 'msg_1', blockedSender: 'a@b.test' });
    expect(api.mailMessages.reportPhishing).toHaveBeenCalledWith('msg_1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: mailKeys.all });
  });
});
