import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { en } from '@weldsuite/i18n/locales/en';

// `crm.customerStatus.*` paths read from the English locale.
vi.mock('@weldsuite/i18n/client', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const read = (path: string) =>
    path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], english);
  return { useTranslations: () => (path: string) => String(read(path) ?? path) };
});

const get = vi.fn();
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ get }) }) }));

import { useCustomerStatusOptions } from './use-weldcrm-customer-statuses';

function row(slug: string, name: string, sortOrder: number, color = 'blue') {
  return { id: `ccst_${slug}`, slug, name, color, sortOrder, createdAt: '', updatedAt: '' };
}

function wrapper({ children }: Readonly<{ children: ReactNode }>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useCustomerStatusOptions', () => {
  it("offers the workspace's statuses in its order, a renamed built-in one by its new name", async () => {
    get.mockResolvedValue({
      data: [row('on_hold', 'On hold', 0, 'amber'), row('active', 'Active', -4, 'green'), row('prospect', 'Lead in', -5)],
    });

    const { result } = renderHook(() => useCustomerStatusOptions(), { wrapper });

    await waitFor(() => expect(result.current.options).toHaveLength(3));
    expect(get).toHaveBeenCalledWith('/customer-statuses');
    expect(result.current.options).toEqual([
      { value: 'prospect', label: 'Lead in', color: 'blue' },
      { value: 'active', label: en.crm.customerStatus.active, color: 'green' },
      { value: 'on_hold', label: 'On hold', color: 'amber' },
    ]);
  });
});
