/** The Results tab's search parameters: the period, the form version, and `tab=responses` to land on the list. */

import { ALL_TIME, parsePeriod } from './period';

export interface ResultsSearch {
  /** A period or `YYYY-MM-DD..YYYY-MM-DD`; left out for all time. */
  range?: string;
  /** Left out for every version. */
  version?: string;
  tab?: 'responses';
}

export function parseResultsSearch(search: Record<string, unknown>): ResultsSearch {
  const range = parsePeriod(search.range);
  return {
    ...(range === ALL_TIME ? {} : { range }),
    ...(typeof search.version === 'string' && search.version !== '' ? { version: search.version } : {}),
    ...(search.tab === 'responses' ? { tab: 'responses' as const } : {}),
  };
}
