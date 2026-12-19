import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const router = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => router.search,
  useNavigate: () => router.navigate,
}));

import { analyticsSearchPatch, parseAnalyticsSearch, useAnalyticsRangeState } from './use-analytics-range-state';

beforeEach(() => {
  router.search = {};
  router.navigate.mockReset();
});

describe('parseAnalyticsSearch', () => {
  it('opens on the last 30 days, compared', () => {
    expect(parseAnalyticsSearch({})).toEqual({ range: 'last_30_days', compare: true });
  });

  it('reads a preset, a custom range and the comparison switch', () => {
    expect(parseAnalyticsSearch({ range: 'last_7_days', compare: 'false' })).toEqual({ range: 'last_7_days', compare: false });
    expect(parseAnalyticsSearch({ range: '2026-11-03..2026-12-18', compare: false })).toEqual({
      range: '2026-11-03..2026-12-18',
      compare: false,
    });
  });

  it('ignores a range it does not know', () => {
    expect(parseAnalyticsSearch({ range: 'forever' }).range).toBe('last_30_days');
    expect(parseAnalyticsSearch({ range: 42 }).range).toBe('last_30_days');
  });
});

describe('analyticsSearchPatch', () => {
  it('leaves the defaults out of the address', () => {
    expect(analyticsSearchPatch({ range: 'last_30_days', compare: true })).toEqual({ range: undefined, compare: undefined });
    expect(analyticsSearchPatch({ range: 'this_month' })).toEqual({ range: 'this_month' });
    expect(analyticsSearchPatch({ compare: false })).toEqual({ compare: false });
  });
});

describe('useAnalyticsRangeState', () => {
  it('reads the address and writes changes into it, replacing the history entry', () => {
    router.search = { range: 'this_month', other: 'kept' };
    const { result } = renderHook(() => useAnalyticsRangeState());
    expect(result.current.range).toBe('this_month');
    expect(result.current.compare).toBe(true);

    result.current.setCompare(false);
    const call = router.navigate.mock.calls.at(-1)?.[0] as { search: (prev: Record<string, unknown>) => Record<string, unknown>; replace: boolean };
    expect(call.replace).toBe(true);
    expect(call.search({ range: 'this_month', other: 'kept' })).toEqual({ range: 'this_month', other: 'kept', compare: false });

    result.current.setRange('2026-11-03..2026-12-18');
    const next = router.navigate.mock.calls.at(-1)?.[0] as { search: (prev: Record<string, unknown>) => Record<string, unknown> };
    expect(next.search({})).toEqual({ range: '2026-11-03..2026-12-18' });
  });
});
