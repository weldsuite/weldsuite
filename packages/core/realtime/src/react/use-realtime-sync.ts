import { useEffect, useRef, useCallback } from 'react';
import { useWorkspaceClientMaybe } from './provider';
import { resolveSyncTopic } from '../topics';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Minimal interface covering the QueryClient methods we need.
 * Compatible with TanStack Query v5 QueryClient — consumers pass their own
 * instance so @weldsuite/realtime doesn't take a runtime dependency on it.
 */
export interface QueryClientLike {
  invalidateQueries(filters?: {
    queryKey?: readonly unknown[];
    predicate?: (query: { queryKey: readonly unknown[] }) => boolean;
  }): Promise<void>;
  setQueryData(queryKey: readonly unknown[], updater: unknown): void;
  removeQueries(filters?: { queryKey?: readonly unknown[] }): void;
}

/**
 * Describes how a single entity type maps to the TanStack Query cache.
 *
 * The bridge uses this to decide what cache operations to perform when
 * a realtime event arrives for this entity type.
 */
export interface EntitySyncConfig {
  /** Query keys to invalidate on any CRUD event (lists, stats, aggregates). */
  invalidate: readonly (readonly unknown[])[];

  /**
   * On 'updated' events: merge the full entity into the detail cache.
   * Called immediately (not debounced) so the UI reflects the change instantly.
   * If not provided, falls back to invalidation only.
   */
  updateDetail?: (qc: QueryClientLike, entityId: string, data: unknown) => void;

  /**
   * On 'deleted' / 'archived' events: remove the entity from caches.
   * Called immediately (not debounced).
   * If not provided, falls back to invalidation only.
   */
  remove?: (qc: QueryClientLike, entityId: string) => void;
}

/**
 * Maps entity topic names (e.g. "project", "task", "contact") to their
 * cache sync configuration. Each app provides its own map.
 */
export type EntitySyncMap = Record<string, EntitySyncConfig>;

export interface RealtimeSyncConfig {
  /** TanStack Query QueryClient instance — pass useQueryClient() from your component. */
  queryClient: QueryClientLike;
  /** Entity-to-cache mapping for this app. */
  syncMap: EntitySyncMap;
  /**
   * Current user's ID. Own-user events still invalidate list query keys so
   * other tabs/screens of the same user refresh. Detail merge/remove is
   * skipped for own events (the mutating tab's onSuccess already wrote the
   * cache; applying a possibly analytics-shaped payload would clobber it).
   */
  currentUserId: string;
  /** Debounce interval in ms for batching list invalidations. Default: 200. */
  debounceMs?: number;
}

/** Whether a query key names one of `ids`: as a key part, or as a value of an object part. */
export function keyMentionsAny(queryKey: readonly unknown[], ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  return queryKey.some((part) => {
    if (typeof part === 'string') return ids.includes(part);
    if (part && typeof part === 'object' && !Array.isArray(part)) {
      return Object.values(part as Record<string, unknown>).some(
        (value) => typeof value === 'string' && ids.includes(value),
      );
    }
    return false;
  });
}

/** The invalidation for one key prefix, skipping the queries of records deleted in this batch. */
export function invalidationFilter(
  queryKey: readonly unknown[],
  deletedIds: readonly string[],
): { queryKey: unknown[]; predicate?: (query: { queryKey: readonly unknown[] }) => boolean } {
  if (deletedIds.length === 0) return { queryKey: queryKey as unknown[] };
  return {
    queryKey: queryKey as unknown[],
    predicate: (query) => !keyMentionsAny(query.queryKey, deletedIds),
  };
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Subscribes to @weldsuite/realtime entity topics and automatically syncs
 * the TanStack Query cache when other users mutate data.
 *
 * - `created` → debounced list invalidation
 * - `updated` → immediate setQueryData on detail cache + debounced list invalidation
 * - `deleted` / `archived` → immediate cache removal + debounced list invalidation
 * - Own-user events still invalidate lists (cross-tab / cross-screen); detail
 *   merge/remove is skipped so the mutating tab's optimistic write wins
 * - On reconnection, all queries are invalidated to catch up on missed events
 *
 * Usage (platform):
 * ```tsx
 * function RealtimeSyncBridge() {
 *   const queryClient = useQueryClient();
 *   const { userId } = useAuth();
 *   useRealtimeSync({
 *     queryClient,
 *     syncMap: platformSyncMap,
 *     currentUserId: userId!,
 *   });
 *   return null;
 * }
 * ```
 */
export function useRealtimeSync(config: RealtimeSyncConfig): void {
  const { queryClient, syncMap, currentUserId, debounceMs = 200 } = config;
  const client = useWorkspaceClientMaybe();

  // Refs for stable access in callbacks without re-subscribing
  const syncMapRef = useRef(syncMap);
  syncMapRef.current = syncMap;
  const userIdRef = useRef(currentUserId);
  userIdRef.current = currentUserId;

  // ---- Debounced invalidation ----

  const pendingKeys = useRef(new Set<readonly unknown[]>());
  // Ids deleted since the last flush: their own queries are not refetched (they answer 404).
  const pendingDeletedIds = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    const keys = pendingKeys.current;
    if (keys.size === 0) return;
    const batch = Array.from(keys);
    keys.clear();
    const deletedIds = Array.from(pendingDeletedIds.current);
    pendingDeletedIds.current.clear();
    for (const queryKey of batch) {
      void queryClient.invalidateQueries(invalidationFilter(queryKey, deletedIds));
    }
  }, [queryClient]);

  const scheduleInvalidation = useCallback(
    (keys: readonly (readonly unknown[])[]) => {
      for (const key of keys) {
        pendingKeys.current.add(key);
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, debounceMs);
    },
    [flush, debounceMs],
  );

  // ---- Topic subscriptions ----

  useEffect(() => {
    if (!client) return;

    const unsubscribes: (() => void)[] = [];
    const map = syncMapRef.current;

    for (const [topic, entityConfig] of Object.entries(map)) {
      // A bare personal topic (`notification`) is subscribed as `notification.<userId>`,
      // and skipped until the user is known.
      const subscribeTopic = resolveSyncTopic(topic, currentUserId);
      if (!subscribeTopic) continue;
      const unsub = client.on(subscribeTopic, (event) => {
        const isOwnEvent =
          Boolean(userIdRef.current) && event.userId === userIdRef.current;
        const entityId = (event.data as Record<string, unknown>)?.id as string | undefined;

        switch (event.event) {
          case 'created':
            scheduleInvalidation(entityConfig.invalidate);
            break;

          case 'updated':
          // 'replaced' is treated as updated — emitted by some routes that
          // fully replace an entity rather than patching it.
          case 'replaced':
            if (!isOwnEvent && entityConfig.updateDetail && entityId) {
              entityConfig.updateDetail(queryClient, entityId, event.data);
            }
            scheduleInvalidation(entityConfig.invalidate);
            break;

          case 'deleted':
          case 'archived':
            if (!isOwnEvent && entityConfig.remove && entityId) {
              entityConfig.remove(queryClient, entityId);
            }
            // A deleted record's detail, still mounted while its panel closes,
            // must not be refetched by the list invalidation (it would 404).
            // An archived one still exists, so its detail refreshes as usual.
            if (event.event === 'deleted' && entityId) pendingDeletedIds.current.add(entityId);
            scheduleInvalidation(entityConfig.invalidate);
            break;

          default:
            // Custom / derived actions (won, lost, stage_changed, converted,
            // qualified, completed, shipped, delivered, approved, rejected,
            // cancelled, placed, unarchived, …) still mutate the entity, so
            // they must at least invalidate the lists. Without this they would
            // silently fall through and the UI would not refresh.
            scheduleInvalidation(entityConfig.invalidate);
            break;
        }
      });
      unsubscribes.push(unsub);
    }

    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      for (const unsub of unsubscribes) {
        unsub();
      }
    };
  }, [client, queryClient, scheduleInvalidation, currentUserId]);

  // ---- Reconnection ----
  //
  // The WorkspaceClient sends its last-seen `eventId` cursor on (re)subscribe,
  // and the server replays missed events from its event log. If the cursor is
  // older than the retention window, the server sends `resync_required` for
  // the affected topics and we fall back to invalidating those query keys.
  //
  // As a defence-in-depth fallback, on a reconnect WITHOUT a cursor we still
  // do the legacy "invalidate everything" sweep — this only fires on the very
  // first reconnect of a brand new tab.

  const hadConnection = useRef(false);

  useEffect(() => {
    if (!client) return;

    return client.onConnectionChange((state) => {
      if (state === 'connected') {
        if (hadConnection.current && !client.cursor) {
          void queryClient.invalidateQueries();
        }
        hadConnection.current = true;
      }
    });
  }, [client, queryClient]);

  // ---- Resync required (cursor expired) — narrow invalidation by topic ----

  useEffect(() => {
    if (!client) return;

    return client.onResyncRequired((topics) => {
      const map = syncMapRef.current;
      for (const topic of topics) {
        const entry = map[topic];
        if (!entry) continue;
        for (const key of entry.invalidate) {
          void queryClient.invalidateQueries({ queryKey: key as unknown[] });
        }
      }
    });
  }, [client, queryClient]);
}
