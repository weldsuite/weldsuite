/**
 * Where a link that asks for a new window goes: the platform's own pages open
 * as tabs, everything else in the system browser. Pure, tested in
 * links.test.ts.
 */
export type LinkTarget =
  | { kind: 'tab'; url: string; background: boolean }
  /** Shift+click, or a page asking for its own window (WeldSlides' presenter view). */
  | { kind: 'window'; url: string; popup: boolean }
  | { kind: 'external'; url: string }
  | { kind: 'none' };

/** Paths on the server's origin the backend answers, not the app: files, webhooks, OAuth starts. */
const BACKEND_PATHS = /^\/(?:api|public|v1)(?:\/|$)/;

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** Whether a URL is one of the platform's own pages on `serverUrl`. */
export function isAppPage(url: string, serverUrl: string): boolean {
  try {
    const target = new URL(url);
    // A blob: URL carries the origin of the page that made it.
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
    return target.origin === new URL(serverUrl).origin && !BACKEND_PATHS.test(target.pathname);
  } catch {
    return false;
  }
}

/** A URL the system browser (or mail, or phone) may be handed. */
export function isExternalUrl(url: string): boolean {
  try {
    return EXTERNAL_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function classifyWindowOpen(opts: { url: string; disposition: string; features: string }, serverUrl: string): LinkTarget {
  const { url, disposition, features } = opts;
  if (isAppPage(url, serverUrl)) {
    if (disposition === 'new-window') return { kind: 'window', url, popup: /\b(?:popup|width|height)\b/.test(features) };
    return { kind: 'tab', url, background: disposition === 'background-tab' };
  }
  return isExternalUrl(url) ? { kind: 'external', url } : { kind: 'none' };
}

/** `/w/acme/weldchat/room/1` → `weldchat`: the app a path belongs to. */
function appSegment(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  return (parts[0] === 'w' ? parts[2] : parts[0]) ?? '';
}

/**
 * The tab a notification's link opens in: the tab already in that app (a
 * pinned one first), so reading a message doesn't take over the page someone
 * is working in. Null when none is, or the link isn't a path in the app.
 */
export function tabForLink<T extends { url: string; pinned: boolean }>(path: string, tabs: readonly T[], serverUrl: string): T | null {
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  const app = appSegment(new URL(path, serverUrl).pathname);
  if (!app) return null;
  const inApp = tabs.filter((tab) => isAppPage(tab.url, serverUrl) && appSegment(new URL(tab.url).pathname) === app);
  return inApp.find((tab) => tab.pinned) ?? inApp[0] ?? null;
}
