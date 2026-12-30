/**
 * Where a page's navigation goes, and what may be granted a permission: the
 * server's own pages and the shell's own are told apart from everything else.
 * Pure, tested in origins.test.ts.
 */
import { isAppPage, isExternalUrl, isServerPage } from './links';
import { parseWebUrl } from './web-pages';

/**
 * OAuth providers and identity hosts that MUST be driven through the system
 * browser (they detect Electron webviews and refuse, or we want them isolated).
 * GitHub's sign-in isn't one: it is a step of connecting GitHub, which ends in
 * the tab it started in.
 */
const EXTERNAL_AUTH_HOSTS = [
  'accounts.google.com',
  'login.microsoftonline.com',
  'login.live.com',
  'appleid.apple.com',
  'www.facebook.com/dialog',
  'oauth.slack.com',
  'slack.com/openid',
];

export interface TrustedOrigins {
  /** The server the shell loads. */
  appUrl: string;
  /** Whether a URL is one of the pages the shell ships. */
  isShellPage(url: string): boolean;
}

/** Where a top-level navigation or redirect of a page with the bridge goes; `site`: another website. */
export type Navigation = 'stay' | 'site' | 'external' | 'block';

export function decideNavigation(url: string, trusted: TrustedOrigins): Navigation {
  // A blob: URL carries the origin of the page that made it.
  if (url === 'about:blank' || trusted.isShellPage(url) || isServerPage(url, trusted.appUrl)) return 'stay';
  const site = parseWebUrl(url);
  if (!site) return isExternalUrl(url) ? 'external' : 'block';
  return EXTERNAL_AUTH_HOSTS.some((host) => (site.host + site.pathname).startsWith(host)) ? 'external' : 'site';
}

/** A permission as Electron names it, asked for by a frame of a page. */
export interface PermissionAsk {
  permission: string;
  /** The URL or origin of the frame that asks. */
  requestingUrl: string;
  /** The URL of the page the frame is in; empty when no page asks (a worker). */
  pageUrl: string;
  /** For `openExternal`: what would be opened. */
  externalUrl?: string;
}

/** Harmless ones an embedded frame (a video, a hosted WeldApp) also gets. */
const EMBEDDABLE_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);

export function allowsPermission(ask: PermissionAsk, trusted: TrustedOrigins): boolean {
  const { permission, requestingUrl, pageUrl } = ask;
  const onAppPage = !pageUrl || isAppPage(pageUrl, trusted.appUrl);
  if (EMBEDDABLE_PERMISSIONS.has(permission)) return onAppPage;
  if (!onAppPage || !isAppPage(requestingUrl, trusted.appUrl)) return false;
  return permission !== 'openExternal' || isExternalUrl(ask.externalUrl ?? '');
}
