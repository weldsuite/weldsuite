import { useCallback, useMemo } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  ANALYTICS_RANGE_PRESETS,
  DEFAULT_ANALYTICS_RANGE,
  analyticsRangeParamSchema,
} from '@weldsuite/app-api-client/schemas/analytics';

export interface AnalyticsRangeState {
  /** A preset, or a custom range `YYYY-MM-DD..YYYY-MM-DD`. */
  range: string;
  compare: boolean;
}

export const DEFAULT_ANALYTICS_COMPARE = true;

/**
 * The range and the comparison switch from the address's search params
 * (`?range=last_7_days&compare=false`). A missing or unknown value is the
 * default: the last 30 days, compared. The router may hand `compare` over as a
 * string or as a boolean, so both read.
 */
export function parseAnalyticsSearch(search: Record<string, unknown>): AnalyticsRangeState {
  const range = analyticsRangeParamSchema.safeParse(search.range);
  const compare = search.compare;
  return {
    range: range.success ? range.data : DEFAULT_ANALYTICS_RANGE,
    compare: compare === false || compare === 'false' || compare === 0 || compare === '0' ? false : DEFAULT_ANALYTICS_COMPARE,
  };
}

/** The search params a state is written as: defaults are left out, so the plain page keeps a plain address. */
export function analyticsSearchPatch(state: Partial<AnalyticsRangeState>): Record<string, string | boolean | undefined> {
  const patch: Record<string, string | boolean | undefined> = {};
  if ('range' in state) patch.range = state.range === DEFAULT_ANALYTICS_RANGE ? undefined : state.range;
  if ('compare' in state) patch.compare = state.compare === DEFAULT_ANALYTICS_COMPARE ? undefined : state.compare;
  return patch;
}

export function isAnalyticsPreset(range: string): boolean {
  return (ANALYTICS_RANGE_PRESETS as readonly string[]).includes(range);
}

/** Reads and writes the range and the comparison in the address (replacing the history entry, so Back leaves the page). */
export function useAnalyticsRangeState() {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const state = useMemo(() => parseAnalyticsSearch(search), [search]);

  const update = useCallback(
    (next: Partial<AnalyticsRangeState>) => {
      const patch = analyticsSearchPatch(next);
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }),
        replace: true,
      });
    },
    [navigate],
  );

  return {
    ...state,
    setRange: useCallback((range: string) => update({ range }), [update]),
    setCompare: useCallback((compare: boolean) => update({ compare }), [update]),
  };
}
