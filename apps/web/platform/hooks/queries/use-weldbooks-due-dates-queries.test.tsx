import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/weldbooks-client', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api/weldbooks-client')>();
  return { ...original, weldbooksApi: { ...original.weldbooksApi, get } };
});

import { accountingKeys } from './use-accounting-queries';
import { dueDatesKeys, useAccountingDueDates } from './use-weldbooks-due-dates-queries';

function setup(options?: { enabled?: boolean }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useAccountingDueDates(30, options), { wrapper });
}

beforeEach(() => get.mockReset());

describe('useAccountingDueDates', () => {
  it('asks for the days ahead and gives the answer itself', async () => {
    const dates = { today: '2027-01-05', until: '2027-02-04', overdueInvoices: null, items: [] };
    get.mockResolvedValue({ data: dates });
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toEqual(dates));
    expect(get).toHaveBeenCalledWith('/accounting-due-dates?days=30');
  });

  it('asks nothing when it is off', () => {
    setup({ enabled: false });
    expect(get).not.toHaveBeenCalled();
  });

  it('is reset with the rest of the accounting entity', () => {
    expect(dueDatesKeys.within(30).slice(0, 1)).toEqual(accountingKeys.all);
  });
});
