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

/** `/w/acme/weldchat/room/1` → workspace `acme`, app `weldchat`. */
function readPath(pathname: string): { workspace: string | null; app: string } {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'w' ? { workspace: parts[1] ?? null, app: parts[2] ?? '' } : { workspace: null, app: parts[0] ?? '' };
}

/**
 * A page's link names no workspace: it means the page's own. Seen from another
 * tab that has to be said, so `/weldchat/room/1` on a page of `/w/acme/…`
 * becomes `/w/acme/weldchat/room/1`.
 */
export function linkFromPage(path: string, pageUrl: string | undefined): string {
  if (!pageUrl || !URL.canParse(pageUrl) || !path.startsWith('/') || path.startsWith('//')) return path;
  const { workspace } = readPath(new URL(pageUrl).pathname);
  return workspace && !path.startsWith('/w/') ? `/w/${workspace}${path}` : path;
}

/** The same link as the pages of its workspace write it. */
export function linkInPage(path: string): string {
  return path.replace(/^\/w\/[^/]+(?=\/)/, '');
}

/**
 * The tab a notification's link opens in: the tab already in that app and
 * workspace (a pinned one first), so reading a message doesn't take over the
 * page someone is working in. Null when none is, or the link isn't a path in
 * the app.
 */
export function tabForLink<T extends { url: string; pinned: boolean }>(path: string, tabs: readonly T[], serverUrl: string): T | null {
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  const link = readPath(new URL(path, serverUrl).pathname);
  if (!link.app) return null;
  const there = tabs.filter((tab) => {
    if (!isAppPage(tab.url, serverUrl)) return false;
    const page = readPath(new URL(tab.url).pathname);
    return page.app === link.app && (link.workspace === null || page.workspace === link.workspace);
  });
  return there.find((tab) => tab.pinned) ?? there[0] ?? null;
}
