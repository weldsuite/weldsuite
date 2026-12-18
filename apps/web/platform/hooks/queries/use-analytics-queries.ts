/**
 * Query hooks for every app's analytics routes (ADR EVT-023): the overview
 * page's one answer, and the metric query for anything else. The app is named
 * by its route prefix (`/api/crm-analytics`), so one pair of hooks serves them
 * all. A new range keeps showing the old numbers until the new ones arrive.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AnalyticsMetricsRequest } from '@weldsuite/app-api-client/schemas/analytics';
import { useAppApi } from '@/lib/api/use-app-api';

export const analyticsKeys = {
  all: ['analytics'] as const,
  overviews: (prefix: string) => [...analyticsKeys.all, prefix, 'overview'] as const,
  overview: (prefix: string, range: string, compare: boolean) =>
    [...analyticsKeys.overviews(prefix), range, compare] as const,
  metrics: (prefix: string, request: AnalyticsMetricsRequest) =>
    [...analyticsKeys.all, prefix, 'metrics', request] as const,
};

interface AnalyticsQueryOptions {
  enabled?: boolean;
}

/** `GET <prefix>/overview?range=&compare=`: the whole overview page. */
export function useAnalyticsOverview(
  prefix: string,
  params: { range: string; compare: boolean },
  options: AnalyticsQueryOptions = {},
) {
  const api = useAppApi();
  return useQuery({
    queryKey: analyticsKeys.overview(prefix, params.range, params.compare),
    queryFn: () => api.analytics.overview(prefix, params),
    enabled: options.enabled ?? true,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

/** `POST <prefix>/metrics`: chosen metrics as totals, series or breakdowns. */
export function useAnalyticsMetrics(
  prefix: string,
  request: AnalyticsMetricsRequest,
  options: AnalyticsQueryOptions = {},
) {
  const api = useAppApi();
  return useQuery({
    queryKey: analyticsKeys.metrics(prefix, request),
    queryFn: () => api.analytics.metrics(prefix, request),
    enabled: options.enabled ?? true,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}
