import { log, flush, sendToLogtail } from '@/lib/logger';
import { isStaleChunkError, keepRouterFromReloading, reloadForStaleChunk } from '@/lib/chunk-reload';
import { applyDesktopChrome } from '@/lib/desktop-chrome';
import { startApp } from './boot/runtime';
import '@/lib/zod-config';

// Intercept all console.error calls and forward to BetterStack.
// This captures errors from the 222+ files that call console.error directly.
const originalConsoleError = console.error;
const consoleArgText = (a: unknown): string => {
  if (typeof a === 'string') return a;
  if (a instanceof Error) return a.message;
  return JSON.stringify(a);
};
console.error = (...args: unknown[]) => {
  originalConsoleError.apply(console, args);

  const message = args.map((a) => consoleArgText(a)).join(' ');
  sendToLogtail(message);
};

// Vite fires `vite:preloadError` when a dynamically imported chunk fails to
// load — almost always a stale tab requesting a hash that a redeploy removed.
// Reload once to boot the latest build instead of surfacing a broken page.
window.addEventListener('vite:preloadError', (event) => {
  const outcome = reloadForStaleChunk();
  if (outcome === 'deferred') {
    // A call is live, so the reload waits for it to end. Let the import reject
    // with its real error (preventDefault would resolve it to `undefined`), so
    // whatever needed the chunk fails visibly and recognisably, and keep the
    // router from reloading on that error by itself.
    keepRouterFromReloading(event.payload);
    return;
  }
  event.preventDefault();
  if (outcome === 'suppressed') {
    log.error('Stale chunk preload failed after reload — new build may be broken');
  }
});

// A stale failure is handled when the tab reloads now or after the live call.
const handledStaleChunk = (error: unknown): boolean =>
  isStaleChunkError(error) && reloadForStaleChunk() !== 'suppressed';

// Global error handlers. A stale dynamic-import failure can surface here when it
// escapes both the `vite:preloadError` event and the router error boundary —
// e.g. a lazy `import()` rejected inside an event handler or a prefetch. Recover
// by reloading once (loop-guarded) instead of logging a dead end.
window.addEventListener('error', (event) => {
  if (handledStaleChunk(event.error)) return;
  log.error('Uncaught exception', {
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
    error: event.error instanceof Error ? event.error.stack : String(event.error),
  });
});

window.addEventListener('unhandledrejection', (event) => {
  if (handledStaleChunk(event.reason)) return;
  log.error('Unhandled promise rejection', {
    reason: event.reason instanceof Error ? event.reason.stack : String(event.reason),
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    // Best effort: the page may be going away, nothing to do if it fails.
    flush().catch(() => {});
  }
});

// In the desktop app: its look, before anything is drawn.
applyDesktopChrome();

// Boot: read /config.json, pick the identity provider, then render the app.
void startApp();
