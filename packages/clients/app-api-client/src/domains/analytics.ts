/**
 * App analytics domain client (ADR EVT-023): every app's analytics routes,
 * `GET <prefix>/overview` and `POST <prefix>/metrics`, where the prefix is the
 * app's (`/api/crm-analytics`). The answers are validated with the Zod schemas
 * of `../schemas/analytics`, so a Rust answer that drifts fails loudly here.
 */

import type { ClientApi } from '../types';
import { buildQueryString } from '../types';
import {
  analyticsMetricsResponseSchema,
  analyticsOverviewSchema,
  type AnalyticsMetricsRequest,
  type AnalyticsMetricsResponse,
  type AnalyticsOverview,
} from '../schemas/analytics';

export interface AnalyticsOverviewParams {
  /** A preset or `YYYY-MM-DD..YYYY-MM-DD`; the server's default (last 30 days) when left out. */
  range?: string;
  /** Compare with the previous period (the server's default is true). */
  compare?: boolean;
  /** Narrows every number of the page (`{ ownerId: "user_1" }`); each app's route says which it reads. */
  filters?: Readonly<Record<string, string | undefined>>;
}

/** The client adds `/api` itself, so `/api/crm-analytics` and `/crm-analytics` mean the same. */
function appPath(prefix: string): string {
  let end = prefix.length;
  while (end > 0 && prefix[end - 1] === '/') end -= 1;
  const path = prefix.slice(0, end);
  const absolute = path.startsWith('/') ? path : `/${path}`;
  return absolute.startsWith('/api/') ? absolute.slice('/api'.length) : absolute;
}

export function createAnalyticsApi(api: ClientApi) {
  return {
    async overview(prefix: string, params: AnalyticsOverviewParams = {}): Promise<AnalyticsOverview> {
      const query = buildQueryString({
        range: params.range,
        compare: params.compare === undefined ? undefined : String(params.compare),
        ...params.filters,
      });
      const response = await api.get<{ data: unknown }>(`${appPath(prefix)}/overview${query}`);
      return analyticsOverviewSchema.parse(response.data);
    },

    async metrics(prefix: string, body: AnalyticsMetricsRequest): Promise<AnalyticsMetricsResponse> {
      const response = await api.post<{ data: unknown }>(`${appPath(prefix)}/metrics`, body);
      return analyticsMetricsResponseSchema.parse(response.data);
    },
  };
}
