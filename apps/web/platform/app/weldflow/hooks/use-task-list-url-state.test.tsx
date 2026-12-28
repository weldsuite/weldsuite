import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ActiveFilter } from '@/components/entity-list';

const url = vi.hoisted(() => ({ search: '', replace: vi.fn() }));
const router = vi.hoisted(() => ({ replace: (href: string) => url.replace(href) }));
vi.mock('@/lib/router', () => ({
  useRouter: () => router,
  usePathname: () => '/weldflow/project/p1/tasks',
  useSearchParams: () => new URLSearchParams(url.search),
}));

import { useTaskListUrlState } from './use-task-list-url-state';

const pill = (field: string, operator: string, value: string): ActiveFilter => ({ id: field, field, operator, value });
const shape = (filters: ActiveFilter[]) => filters.map((f) => [f.field, f.operator, f.value]);
const lastUrl = () => new URL(url.replace.mock.calls.at(-1)?.[0] as string, 'http://x');

beforeEach(() => {
  url.search = '';
  url.replace.mockReset();
});

describe('useTaskListUrlState', () => {
  it('opens a list with the filters and search of its address', () => {
    url.search = 'filter=assignee:is:usr_1&filter=status:not:done&q=invoice';
    const { result } = renderHook(() => useTaskListUrlState());
    expect(shape(result.current.activeFilters)).toEqual([['assignee', 'is', 'usr_1'], ['status', 'is not', 'done']]);
    expect(result.current.searchQuery).toBe('invoice');
    expect(url.replace).not.toHaveBeenCalled();
  });

  it('writes finished pills to the address, keeps an unfinished one here and leaves other parameters alone', () => {
    url.search = 'stack=task:t1';
    const { result } = renderHook(() => useTaskListUrlState());
    act(() => result.current.setActiveFilters([pill('label', 'is', 'a'), pill('label', 'is not', 'b'), pill('priority', 'is', '')]));
    expect(lastUrl().searchParams.getAll('filter')).toEqual(['label:is:a', 'label:not:b']);
    expect(lastUrl().searchParams.get('stack')).toBe('task:t1');
    expect(shape(result.current.activeFilters)).toContainEqual(['priority', 'is', '']);
  });

  it('writes the search once typing stops', async () => {
    const { result } = renderHook(() => useTaskListUrlState());
    act(() => result.current.setSearchQuery('inv'));
    expect(url.replace).not.toHaveBeenCalled();
    await waitFor(() => expect(lastUrl().searchParams.get('q')).toBe('inv'));
  });

  it('empties the search when a link opens the plain list', () => {
    url.search = 'q=invoice';
    const { result, rerender } = renderHook(() => useTaskListUrlState());
    url.search = '';
    rerender();
    expect(result.current.searchQuery).toBe('');
  });

  it('ignores a filter it cannot read', () => {
    url.search = 'filter=status&filter=status:maybe:done&filter=status:toString:done&filter=status:is:';
    const { result } = renderHook(() => useTaskListUrlState());
    expect(result.current.activeFilters).toEqual([]);
  });
});
