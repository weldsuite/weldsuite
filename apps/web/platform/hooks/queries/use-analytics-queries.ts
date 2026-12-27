/**
 * Query hooks for every app's analytics routes (ADR EVT-023): the overview
 * page's one answer, and the metric query for anything else. The app is named
 * by its route prefix (`/api/crm-analytics`), so one pair of hooks serves them
 * all. A new range keeps showing the old numbers until the new ones arrive.
 * The client is built per request from the shared transport, like the
 * activity hooks do, so `useAppApi` doesn't build every domain for it.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AnalyticsMetricsRequest } from '@weldsuite/app-api-client/schemas/analytics';
import { createAnalyticsApi } from '@weldsuite/app-api-client/domains/analytics';
import { useAppApiClient } from '@/lib/api/use-app-api';

/** What narrows an overview's numbers, by the name its route reads (`ownerId`). */
export type AnalyticsFilters = Readonly<Record<string, string | undefined>>;

export const analyticsKeys = {
  all: ['analytics'] as const,
  overviews: (prefix: string) => [...analyticsKeys.all, prefix, 'overview'] as const,
  overview: (prefix: string, range: string, compare: boolean, filters: AnalyticsFilters = {}) =>
    [...analyticsKeys.overviews(prefix), range, compare, filters] as const,
  metrics: (prefix: string, request: AnalyticsMetricsRequest) =>
    [...analyticsKeys.all, prefix, 'metrics', request] as const,
};

interface AnalyticsQueryOptions {
  enabled?: boolean;
}

/** `GET <prefix>/overview?range=&compare=`, with an app's own filters: the whole overview page. */
export function useAnalyticsOverview(
  prefix: string,
  params: { range: string; compare: boolean; filters?: AnalyticsFilters },
  options: AnalyticsQueryOptions = {},
) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: analyticsKeys.overview(prefix, params.range, params.compare, params.filters),
    queryFn: async () => createAnalyticsApi(await getClient()).overview(prefix, params),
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
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: analyticsKeys.metrics(prefix, request),
    queryFn: async () => createAnalyticsApi(await getClient()).metrics(prefix, request),
    enabled: options.enabled ?? true,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}
