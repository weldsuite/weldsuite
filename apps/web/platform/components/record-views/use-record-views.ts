import { useMemo } from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import type { DataResponse } from '@weldsuite/app-api-client/types';
import {
  RECORD_VIEWS_MAX,
  type RecordView,
  type RecordViewRef,
  type ResolveRecordViewsInput,
  type ResolveRecordViewsResult,
} from '@weldsuite/app-api-client/schemas/record-views';
import { useRefreshOnEvents } from '@/components/live-blocks/use-live-source';
import { recordKey, topicsOf } from './records';

export type RecordViews = Record<string, RecordView | null>;
export type LoadRecordViews = (input: ResolveRecordViewsInput) => Promise<DataResponse<ResolveRecordViewsResult>>;

/** The records without repeats, in one order whatever order they were found in. */
export function uniqueRefs(refs: Iterable<RecordViewRef>): RecordViewRef[] {
  const seen = new Map<string, RecordViewRef>();
  for (const ref of refs) seen.set(recordKey(ref), ref);
  return [...seen.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, ref]) => ref);
}

/** What any number of records show, asked for in as many requests as it takes. */
export async function loadRecordViews(load: LoadRecordViews, refs: readonly RecordViewRef[]): Promise<RecordViews> {
  const out: RecordViews = {};
  for (let i = 0; i < refs.length; i += RECORD_VIEWS_MAX) Object.assign(out, (await load({ refs: refs.slice(i, i + RECORD_VIEWS_MAX) })).data.views);
  return out;
}

/**
 * What the records in a board or document show to this person, kept up to
 * date: a task moved on or a deal renamed changes on everyone's screen
 * without a reload. Pass `refs` from {@link uniqueRefs}.
 */
export function useRecordViews(queryKey: QueryKey, refs: readonly RecordViewRef[], load: LoadRecordViews) {
  const views = useQuery({
    queryKey: [...queryKey, refs.map(recordKey).join(',')],
    queryFn: () => loadRecordViews(load, refs),
    enabled: refs.length > 0,
    staleTime: 60_000,
    placeholderData: (previous) => previous,
    // Names stay out of the browser's storage, so nothing outlives the reader's access.
    meta: { persist: false },
  });
  const topics = useMemo(() => topicsOf(refs), [refs]);
  useRefreshOnEvents(topics, () => void views.refetch());
  return views;
}
