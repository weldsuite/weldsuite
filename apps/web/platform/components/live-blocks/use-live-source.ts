import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useWorkspaceClientMaybe } from '@weldsuite/realtime/react';
import type { LiveBlockRef } from '@weldsuite/app-api-client/schemas/live-blocks';
import { useAppApi, useAppApiClient } from '@/lib/api/use-app-api';
import { liveFailureOf, liveTopicsOf, loadLiveSource, type LiveSourceApi } from './sources';

/** Events arriving within this window cause one refetch: an import publishes one per record. */
const REALTIME_REFETCH_MS = 5000;

export function useLiveSourceApi(): LiveSourceApi {
  const { liveBlocks, weldpanel } = useAppApi();
  const { getClient } = useAppApiClient();
  return useMemo(() => ({ liveBlocks, weldpanel, getClient }), [liveBlocks, weldpanel, getClient]);
}

/**
 * A live block's data: fetched every time the block opens, on `refetch`, and
 * when the source's records change. It is never written to the browser's
 * storage, so nothing outlives the reader's access.
 */
export function useLiveSource(ref: LiveBlockRef) {
  const api = useLiveSourceApi();
  const query = useQuery({
    queryKey: ['live-blocks', ref],
    queryFn: () => loadLiveSource(api, ref),
    staleTime: 0,
    refetchOnMount: 'always',
    gcTime: 5 * 60 * 1000,
    // Asking again does not change a refusal.
    retry: (failures, error) => liveFailureOf(error) === 'error' && failures < 2,
    meta: { persist: false },
  });

  const { refetch } = query;
  const refresh = useCallback(() => void refetch(), [refetch]);
  useRefreshOnEvents(liveTopicsOf(ref, query.data), refresh);
  return query;
}

/** Calls `refresh` after an event on any of `topics`; for a tab in the background, once it is looked at again. */
export function useRefreshOnEvents(topics: readonly string[], refresh: () => void): void {
  const client = useWorkspaceClientMaybe();
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);
  const key = topics.join(' ');

  useEffect(() => {
    if (!client || !key) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let waiting = false;

    const run = () => {
      timer = null;
      if (document.hidden) waiting = true;
      else refreshRef.current();
    };
    const schedule = () => {
      timer ??= setTimeout(run, REALTIME_REFETCH_MS);
    };
    const onVisible = () => {
      if (document.hidden || !waiting) return;
      waiting = false;
      refreshRef.current();
    };

    const names = key.split(' ');
    const stops = names.map((topic) => client.on(topic, schedule));
    // Events were missed while the connection was away.
    stops.push(client.onResyncRequired((missed) => {
      if (missed.some((topic) => names.includes(topic))) schedule();
    }));
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      stops.forEach((stop) => stop());
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, key]);
}
