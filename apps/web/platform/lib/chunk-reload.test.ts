import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyRouteComponent } from '@tanstack/react-router';

type ChunkReload = typeof import('./chunk-reload');

const STALE = 'Failed to fetch dynamically imported module: https://app.weldsuite.org/assets/page-abc123.js';

const originalLocation = window.location;
let reload: ReturnType<typeof vi.fn>;
let serverAnswers: boolean;
let mod: ChunkReload;

beforeEach(async () => {
  // The hold registry is module state: start every test from a fresh module.
  vi.resetModules();
  mod = await import('./chunk-reload');
  sessionStorage.clear();
  reload = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, reload },
  });
  serverAnswers = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (!serverAnswers) throw new TypeError('Failed to fetch');
      return new Response(null, { status: 200 });
    }),
  );
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

describe('isStaleChunkError', () => {
  it.each([
    STALE,
    'error loading dynamically imported module: https://app.weldsuite.org/assets/a.js',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/page-abc123.css',
    "Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of 'text/html'.",
  ])('recognises %s', (message) => {
    expect(mod.isStaleChunkError(new TypeError(message))).toBe(true);
  });

  it('ignores other errors', () => {
    expect(mod.isStaleChunkError(new Error('boom'))).toBe(false);
    expect(mod.isStaleChunkError(undefined)).toBe(false);
  });
});

describe('reloadForStaleChunk', () => {
  it('reloads when no call is live, once per guard window', async () => {
    expect(await mod.reloadForStaleChunk()).toBe('reloading');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await mod.reloadForStaleChunk()).toBe('suppressed');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the app up without a connection, and notices when it is back (TASK-851)', async () => {
    serverAnswers = false;
    expect(await mod.reloadForStaleChunk()).toBe('offline');
    expect(reload).not.toHaveBeenCalled();
    expect(mod.getStaleChunkReloadState().offline).toBe(true);

    await vi.advanceTimersByTimeAsync(mod.OFFLINE_RECHECK_MS);
    expect(mod.getStaleChunkReloadState().offline).toBe(true);
    serverAnswers = true;
    await vi.advanceTimersByTimeAsync(mod.OFFLINE_RECHECK_MS);
    expect(mod.getStaleChunkReloadState().offline).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload a page the user left while the server was answering', async () => {
    const left = new AbortController();
    const outcome = mod.reloadForStaleChunk(left.signal);
    left.abort();
    await outcome;
    expect(reload).not.toHaveBeenCalled();
  });

  it('waits for the call to end, then reloads after the grace period', async () => {
    const release = mod.holdStaleChunkReload();
    expect(await mod.reloadForStaleChunk()).toBe('deferred');
    expect(mod.getStaleChunkReloadState()).toMatchObject({ held: true, pending: true });
    expect(reload).not.toHaveBeenCalled();

    release();
    expect(mod.getStaleChunkReloadState()).toMatchObject({ held: false, pending: true });
    await vi.advanceTimersByTimeAsync(mod.HELD_RELOAD_GRACE_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offers the update instead when the user left the waiting page', async () => {
    const release = mod.holdStaleChunkReload();
    await mod.reloadForStaleChunk();
    mod.cancelPendingStaleChunkReload();
    release();
    await vi.advanceTimersByTimeAsync(mod.HELD_RELOAD_GRACE_MS * 2);
    expect(reload).not.toHaveBeenCalled();
    expect(mod.getStaleChunkReloadState()).toMatchObject({ pending: false, updateReady: true });
  });

  it('keeps waiting when the user switches straight into another call', async () => {
    const leaveFirst = mod.holdStaleChunkReload();
    await mod.reloadForStaleChunk();
    leaveFirst();
    await vi.advanceTimersByTimeAsync(500);
    const leaveSecond = mod.holdStaleChunkReload();
    await vi.advanceTimersByTimeAsync(mod.HELD_RELOAD_GRACE_MS * 2);
    expect(reload).not.toHaveBeenCalled();

    leaveSecond();
    await vi.advanceTimersByTimeAsync(mod.HELD_RELOAD_GRACE_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('holds while any call is live', async () => {
    const releaseChat = mod.holdStaleChunkReload();
    const releasePhone = mod.holdStaleChunkReload();
    await mod.reloadForStaleChunk();
    releaseChat();
    releaseChat(); // releasing twice does not drop another call's hold
    await vi.advanceTimersByTimeAsync(mod.HELD_RELOAD_GRACE_MS * 2);
    expect(reload).not.toHaveBeenCalled();
    releasePhone();
    await vi.advanceTimersByTimeAsync(mod.HELD_RELOAD_GRACE_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload after a call when no update came in', async () => {
    const release = mod.holdStaleChunkReload();
    release();
    await vi.advanceTimersByTimeAsync(mod.HELD_RELOAD_GRACE_MS * 2);
    expect(reload).not.toHaveBeenCalled();
  });

  it('tells subscribers when an update starts waiting', async () => {
    const listener = vi.fn();
    mod.subscribeStaleChunkReload(listener);
    mod.holdStaleChunkReload();
    await mod.reloadForStaleChunk();
    await mod.reloadForStaleChunk();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(2); // held, then pending; the repeat changes nothing
  });
});

describe('noteStaleChunk', () => {
  it('offers the update and never reloads by itself (TASK-857)', async () => {
    expect(await mod.noteStaleChunk()).toBe(true);
    expect(mod.getStaleChunkReloadState()).toMatchObject({ updateReady: true, offline: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reload).not.toHaveBeenCalled();

    await mod.reloadToUpdate();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says there is no connection instead of an update', async () => {
    serverAnswers = false;
    await mod.noteStaleChunk();
    expect(mod.getStaleChunkReloadState()).toMatchObject({ updateReady: false, offline: true });
    await mod.reloadToUpdate();
    expect(reload).not.toHaveBeenCalled();
  });

  it('reports a chunk still missing right after a reload', async () => {
    await mod.reloadForStaleChunk();
    expect(await mod.noteStaleChunk()).toBe(false);
  });
});

describe('keepRouterFromReloading', () => {
  // TanStack Router's lazy route component reloads by itself when its chunk is
  // missing. These pin how it decides, which keepRouterFromReloading relies on.
  function failedRouteComponent(error: Error) {
    const Lazy = lazyRouteComponent(() => Promise.reject(error)) as unknown as ((props: object) => unknown) & {
      preload: () => Promise<void>;
    };
    return Lazy;
  }

  function renderOnce(Lazy: (props: object) => unknown): unknown {
    try {
      return Lazy({});
    } catch (thrown) {
      return thrown;
    }
  }

  it('the router reloads on a missing route chunk by default', async () => {
    const Lazy = failedRouteComponent(new TypeError(STALE));
    await Lazy.preload();
    renderOnce(Lazy);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stops the router from reloading, so the route error boundary gets the error', async () => {
    const error = new TypeError(STALE);
    mod.keepRouterFromReloading(error);
    const Lazy = failedRouteComponent(error);
    await Lazy.preload();
    expect(renderOnce(Lazy)).toBe(error);
    expect(reload).not.toHaveBeenCalled();
  });
});
