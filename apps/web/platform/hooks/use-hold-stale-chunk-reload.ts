import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  cancelPendingStaleChunkReload,
  checkConnection,
  getStaleChunkReloadState,
  holdStaleChunkReload,
  isStaleChunkError,
  reloadForStaleChunk,
  subscribeStaleChunkReload,
  type StaleChunkReloadState,
} from '@/lib/chunk-reload';

/**
 * While `active` (a call or meeting is live), a new frontend version does not
 * reload the page: the reload waits until the call is over. See
 * `lib/chunk-reload.ts`.
 */
export function useHoldStaleChunkReload(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    return holdStaleChunkReload();
  }, [active]);
}

/** Whether an update or a lost connection has to be shown, and whether a call holds the reload. */
export function useStaleChunkReloadState(): StaleChunkReloadState {
  return useSyncExternalStore(subscribeStaleChunkReload, getStaleChunkReloadState, getStaleChunkReloadState);
}

/**
 * How a page whose code can't be loaded recovers:
 * - `none`: the error is something else;
 * - `updating`: the page reloads into the new version;
 * - `waiting`: it does once the live call ends;
 * - `offline`: it does once there is a connection again;
 * - `broken`: it already reloaded, so the new version is broken.
 */
export type StaleChunkRecovery = 'none' | 'updating' | 'waiting' | 'offline' | 'broken';

/** For an error fallback: reloads for a stale chunk as soon as that is safe. */
export function useStaleChunkRecovery(error: unknown): { recovery: StaleChunkRecovery; retry: () => void } {
  const stale = isStaleChunkError(error);
  const { held, offline } = useStaleChunkReloadState();
  const [broken, setBroken] = useState(false);

  // Runs again when the connection comes back.
  useEffect(() => {
    if (!stale || offline) return;
    const left = new AbortController();
    void reloadForStaleChunk(left.signal).then((outcome) => {
      if (outcome === 'suppressed' && !left.signal.aborted) setBroken(true);
    });
    return () => left.abort();
  }, [stale, offline]);

  useEffect(() => cancelPendingStaleChunkReload, []);

  let recovery: StaleChunkRecovery = 'none';
  if (stale) {
    if (broken) recovery = 'broken';
    else if (offline) recovery = 'offline';
    else recovery = held ? 'waiting' : 'updating';
  }
  return { recovery, retry: () => void checkConnection() };
}
