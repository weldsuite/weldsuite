import { log, flush, sendToLogtail } from '@/lib/logger';
import { isStaleChunkError, keepRouterFromReloading, noteStaleChunk } from '@/lib/chunk-reload';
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

// A chunk that can't be loaded: a stale tab asking for a hash that a redeploy
// removed, or no connection. Never reload here: this fires in the background
// (pointing at a menu item preloads its page), while someone may be typing.
const recordStaleChunk = (): void => {
  void noteStaleChunk().then((recorded) => {
    if (!recorded) log.error('Stale chunk preload failed after reload — new build may be broken');
  });
};

// Vite fires `vite:preloadError` when a dynamically imported chunk fails to
// load. The import still rejects with its real error (preventDefault would
// resolve it to `undefined`), so a page that needed the chunk ends in its error
// boundary, which reloads when that is safe; the router must not do it first.
window.addEventListener('vite:preloadError', (event) => {
  keepRouterFromReloading(event.payload);
  recordStaleChunk();
});

const handledStaleChunk = (error: unknown): boolean => {
  if (!isStaleChunkError(error)) return false;
  recordStaleChunk();
  return true;
};

// Global error handlers. A stale dynamic-import failure can surface here when it
// escapes both the `vite:preloadError` event and the router error boundary —
// e.g. a lazy `import()` rejected inside an event handler or a prefetch. Offer
// the update instead of logging a dead end.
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
