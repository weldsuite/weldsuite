// Recovery from "stale chunk" failures after a redeploy.
//
// The platform is a Vite SPA served by the WeldSuite server. Each build emits
// content-hashed chunks (e.g. `call-overlay-DxU6oOZU.js`), and an image carries
// only its own, so a tab still running the previous build's entry asks for
// chunks the new release doesn't have. The server answers those from the copies
// it keeps in the bucket for about a week after a release
// (`rust/bins/weldsuite/src/spa_archive.rs`), so a tab in a call can open every
// screen. What is below is for when that has no answer: a tab older than that,
// an install without object storage, or a copy that failed.
//
// Such a miss is a real 404 (`public/assets/404.html`), and the dynamic
// `import()` throws "Failed to fetch dynamically imported module". A host that
// answers with the SPA fallback `index.html` instead (200, MIME `text/html`)
// makes it "Expected a JavaScript-or-Wasm module script but the server
// responded with a MIME type of text/html". Both shapes are handled here.
//
// The cure is to force the stale tab to reload once so it boots the new
// `index.html` with the current hash map. The guard below prevents a genuinely
// broken deploy (chunk missing in the *new* build too) from reload-looping.
//
// But a reload also throws away whatever is typed and open, and without a
// connection it swaps the app for the browser's error page. So:
//
// - A chunk that fails in the background (pointing at a menu item preloads its
//   page) only records that an update is ready (`noteStaleChunk`); the user is
//   asked to reload when it suits them (<ReloadHoldDuringCalls/>).
// - Only a page that can't be shown at all reloads by itself
//   (`reloadForStaleChunk`, called by the error fallbacks).
// - Nothing reloads unless the server answers first. Without a connection the
//   app stays up, says so, and checks again until the connection is back.
//
// A reload ends any call or meeting the tab is in, so while one is live the
// reload is HELD (`holdStaleChunkReload`, taken by <ReloadHoldDuringCalls/>):
// the failure is recorded instead, and the reload runs once the last hold is
// released, after a short grace period so leaving one call to join another
// (the call switch) does not count as "the call ended".

const RELOAD_KEY = 'weldsuite:chunk-reload-at';
// A real reload + reboot is near-instant; a legitimate post-deploy recovery
// will not re-throw within this window. A repeat error inside it means the new
// build is itself broken — show the error instead of looping.
const MIN_RELOAD_INTERVAL_MS = 10_000;
/**
 * How long after the last call ends a held reload waits. Covers the call
 * switch (leave, then join the next call) and lets the leave reach the server.
 */
export const HELD_RELOAD_GRACE_MS = 3_000;
/** Served by every host of the SPA; boot reads it too. */
const PROBE_URL = '/config.json';
const PROBE_TIMEOUT_MS = 5_000;
/** How often the server is asked again while it can't be reached. */
export const OFFLINE_RECHECK_MS = 15_000;
// TanStack Router's lazyRouteComponent reloads the page on its own when a
// route chunk fails to load, once per error message, remembered under this
// sessionStorage prefix. See `keepRouterFromReloading`.
const ROUTER_RELOAD_KEY_PREFIX = 'tanstack_router_reload:';

/** True when `error` looks like a stale dynamic-import / module-preload failure. */
export function isStaleChunkError(error: unknown): boolean {
  let message = '';
  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === 'string') {
    message = error;
  }
  if (!message) return false;
  return (
    /Failed to fetch dynamically imported module/i.test(message) ||
    /error loading dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) || // Safari
    /Unable to preload CSS for/i.test(message) || // Vite: a chunk's stylesheet is gone
    (/module script/i.test(message) && /text\/html/i.test(message)) // wrong MIME
  );
}

/**
 * What `reloadForStaleChunk` did:
 * - `reloading`: the page is reloading;
 * - `deferred`: a call is live, so the reload waits until it ends;
 * - `offline`: the server can't be reached, so a reload would lose the app;
 * - `suppressed`: the tab reloaded moments ago, so the new build is broken too.
 */
export type StaleChunkReloadOutcome = 'reloading' | 'deferred' | 'offline' | 'suppressed';

/** What the UI shows. */
export interface StaleChunkReloadState {
  /** A call holds the reload. */
  held: boolean;
  /** A page that can't be shown waits for that call to end, to reload. */
  pending: boolean;
  /** A new version is there; the user reloads when it suits them. */
  updateReady: boolean;
  /** Loading code failed because the server can't be reached. */
  offline: boolean;
}

const holds = new Set<object>();
let pending = false;
let updateReady = false;
let offline = false;
let heldReloadTimer: ReturnType<typeof setTimeout> | undefined;
let offlineTimer: ReturnType<typeof setTimeout> | undefined;
let snapshot: StaleChunkReloadState = { held: false, pending: false, updateReady: false, offline: false };
const listeners = new Set<() => void>();

function publish(): void {
  const next = { held: holds.size > 0, pending, updateReady, offline };
  if (
    snapshot.held === next.held &&
    snapshot.pending === next.pending &&
    snapshot.updateReady === next.updateReady &&
    snapshot.offline === next.offline
  ) {
    return;
  }
  snapshot = next;
  // Callers may be rendering (the error fallbacks): notify after, so a
  // subscriber's state update never lands in another component's render.
  queueMicrotask(() => {
    for (const listener of listeners) listener();
  });
}

let probe: Promise<boolean> | undefined;

async function askServer(): Promise<boolean> {
  if (navigator.onLine === false) return false;
  try {
    const response = await fetch(PROBE_URL, {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.status < 500;
  } catch {
    return false;
  }
}

/**
 * Whether the server answers, which `navigator.onLine` alone can't tell (Wi-Fi
 * without internet counts as online). Records the answer; while it is no, asks
 * again until it is yes.
 */
export function checkConnection(): Promise<boolean> {
  probe ??= askServer().then((reachable) => {
    probe = undefined;
    offline = !reachable;
    clearTimeout(offlineTimer);
    offlineTimer = undefined;
    globalThis.removeEventListener('online', recheck);
    if (offline) {
      offlineTimer = setTimeout(recheck, OFFLINE_RECHECK_MS);
      globalThis.addEventListener('online', recheck);
    }
    publish();
    return reachable;
  });
  return probe;
}

function recheck(): void {
  void checkConnection();
}

function reloadedMomentsAgo(): boolean {
  try {
    return Date.now() - Number(sessionStorage.getItem(RELOAD_KEY) || 0) < MIN_RELOAD_INTERVAL_MS;
  } catch {
    // sessionStorage unavailable (private mode / blocked): reload anyway.
    return false;
  }
}

function defer(): StaleChunkReloadOutcome {
  pending = true;
  publish();
  return 'deferred';
}

/**
 * Reload once to pick up the latest build, for a page that can't be shown
 * without it. Guarded by `sessionStorage` so a broken deploy cannot
 * reload-loop, held while a call is live (the reload then runs when the call
 * ends), and skipped without a connection. Aborting `signal` (the user left the
 * page) stops a reload that hasn't started.
 */
export async function reloadForStaleChunk(signal?: AbortSignal): Promise<StaleChunkReloadOutcome> {
  if (holds.size > 0) return defer();
  if (reloadedMomentsAgo()) return 'suppressed';
  if (!(await checkConnection())) return 'offline';
  if (signal?.aborted) return 'suppressed';
  // A call may have started, or another caller reloaded, while the server answered.
  if (holds.size > 0) return defer();
  if (reloadedMomentsAgo()) return 'suppressed';
  try {
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // As above.
  }
  globalThis.location.reload();
  return 'reloading';
}

/**
 * The user left the page that was waiting for a call to end: what they do now
 * must not be reloaded away, so the update is offered instead.
 */
export function cancelPendingStaleChunkReload(): void {
  if (!pending) return;
  pending = false;
  updateReady = true;
  publish();
}

/**
 * A chunk failed to load while the page on screen still works. Never reloads:
 * records an update to offer, or that there is no connection. False when the
 * tab reloaded moments ago, so the new build itself may be broken.
 */
export async function noteStaleChunk(): Promise<boolean> {
  if (reloadedMomentsAgo()) return false;
  if (!updateReady && (await checkConnection())) {
    updateReady = true;
    publish();
  }
  return true;
}

/** The user chose to reload into the new version. */
export async function reloadToUpdate(): Promise<void> {
  if (await checkConnection()) globalThis.location.reload();
}

/**
 * Hold stale-chunk reloads until the returned release function runs (a call
 * is live). Releasing the last hold runs a reload that was deferred meanwhile,
 * after `HELD_RELOAD_GRACE_MS`, unless a new hold is taken first.
 */
export function holdStaleChunkReload(): () => void {
  const hold = {};
  holds.add(hold);
  clearTimeout(heldReloadTimer);
  heldReloadTimer = undefined;
  publish();
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return;
    publish();
    if (!pending) return;
    heldReloadTimer = setTimeout(() => {
      heldReloadTimer = undefined;
      if (holds.size > 0 || !pending) return;
      pending = false;
      publish();
      void reloadForStaleChunk();
    }, HELD_RELOAD_GRACE_MS);
  };
}

/** For useSyncExternalStore: the same object until something changes. */
export function getStaleChunkReloadState(): StaleChunkReloadState {
  return snapshot;
}

export function subscribeStaleChunkReload(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * TanStack Router's `lazyRouteComponent` reloads the page by itself when a
 * route chunk is missing, without our checks. Mark the error as already handled
 * the way it checks (`tanstack_router_reload:<message>` in sessionStorage), so
 * the failure reaches the route's error boundary instead.
 * `chunk-reload.test.ts` pins this against the installed router.
 */
export function keepRouterFromReloading(error: unknown): void {
  if (!(error instanceof Error)) return;
  try {
    sessionStorage.setItem(`${ROUTER_RELOAD_KEY_PREFIX}${error.message}`, '1');
  } catch {
    // sessionStorage unavailable: the router cannot reload by itself either.
  }
}
