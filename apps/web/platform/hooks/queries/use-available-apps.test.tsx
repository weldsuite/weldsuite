import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();
const edition = vi.hoisted(() => ({ offered: null as ReadonlySet<string> | null }));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ get }) }) }));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  offeredModules: () => edition.offered,
  isAppOffered: (code: string) => edition.offered?.has(code) ?? true,
}));

import { useAvailableApps } from './use-settings-queries';

const fromServer = (code: string) => ({
  code,
  name: code,
  description: 'What an older catalog said',
  icon: '',
  category: 'sales',
  provider: 'WeldSuite',
  verified: true,
  isInstalled: false,
  contactUrl: 'mailto:support@weldsuite.com',
});

function renderApps() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useAvailableApps(), { wrapper });
}

describe('useAvailableApps', () => {
  afterEach(() => {
    edition.offered = null;
    get.mockReset();
  });

  it("lists every app the server sends, with this build's listing", async () => {
    get.mockResolvedValue({ data: [fromServer('weldcrm'), fromServer('weldmail')] });
    const { result } = renderApps();
    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(get).toHaveBeenCalledWith('/app-catalog?codes=canonical');
    expect(result.current.data?.[0]).toMatchObject({ code: 'weldcrm', name: 'WeldCRM', contactUrl: 'mailto:support@weldsuite.eu' });
  });

  it('lists only the apps this deployment offers', async () => {
    edition.offered = new Set(['weldcrm']);
    get.mockResolvedValue({ data: [fromServer('weldcrm'), fromServer('weldmail')] });
    const { result } = renderApps();
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.map((app) => app.code)).toEqual(['weldcrm']);
    expect(result.current.data?.[0].contactUrl).toBe('mailto:support@weldsuite.eu');
  });
});
