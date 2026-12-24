import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => api }) }));

import {
  projectKeys,
  useDeleteProjectAnalyticsChart,
  useDuplicateProjectAnalyticsChart,
  useUpdateProjectAnalyticsChartLayouts,
} from './use-projects-queries';

let client: QueryClient;

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  vi.spyOn(client, 'invalidateQueries');
  api.patch.mockResolvedValue({ data: { updated: 1 } });
  api.post.mockResolvedValue({ data: { id: 'copy' } });
  api.delete.mockResolvedValue(undefined);
});

describe("a report's charts", () => {
  it('saves the positions, and refetches the charts without their data', async () => {
    const { result } = renderHook(() => useUpdateProjectAnalyticsChartLayouts(), { wrapper });
    const layouts = [{ chartId: 'a', layout: { x: 0, y: 0, w: 6, h: 6, minW: 4, minH: 6 } }];
    await act(() => result.current.mutateAsync({ reportId: 'rep', layouts }));
    expect(api.patch).toHaveBeenCalledWith('/project-analytics/reports/rep/charts/layouts', { layouts });
    expect(vi.mocked(client.invalidateQueries).mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: projectKeys.analyticsCharts('rep'), exact: true },
      { queryKey: projectKeys.analyticsReport('rep'), exact: true },
    ]);
  });

  it('duplicates a chart and gives the id of the copy', async () => {
    const { result } = renderHook(() => useDuplicateProjectAnalyticsChart(), { wrapper });
    const copy = await act(() => result.current.mutateAsync({ reportId: 'rep', chartId: 'a' }));
    expect(copy.data.id).toBe('copy');
    expect(api.post).toHaveBeenCalledWith('/project-analytics/reports/rep/charts/a/duplicate', {});
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: projectKeys.analyticsReports() });
  });

  it('deletes a chart', async () => {
    const { result } = renderHook(() => useDeleteProjectAnalyticsChart(), { wrapper });
    await act(() => result.current.mutateAsync({ reportId: 'rep', chartId: 'a' }));
    expect(api.delete).toHaveBeenCalledWith('/project-analytics/reports/rep/charts/a');
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: projectKeys.analyticsReports() });
  });

  it('leaves the page as it is when the change fails', async () => {
    api.patch.mockRejectedValue(new Error('no'));
    const { result } = renderHook(() => useUpdateProjectAnalyticsChartLayouts(), { wrapper });
    await expect(act(() => result.current.mutateAsync({ reportId: 'rep', layouts: [] }))).rejects.toThrow('no');
    expect(client.invalidateQueries).not.toHaveBeenCalled();
  });
});
