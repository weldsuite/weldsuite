/**
 * Where a page's navigation goes, and what may be granted a permission: the
 * server's own pages, its sign-in host and the shell's own pages are told apart
 * from everything else. Pure, tested in origins.test.ts.
 *
 * Other https pages do load in a tab (an OAuth connection or a checkout has to
 * come back to the browser that started it). They get the preload's bridge but
 * no answer from it: index.ts answers our own pages only.
 */
import { isAppPage, isExternalUrl } from './links';

/**
 * OAuth providers and identity hosts that MUST be driven through the system
 * browser (they detect Electron webviews and refuse, or we want them isolated).
 * GitHub's sign-in isn't one: it is a step of connecting GitHub, which ends in
 * the browser it started in.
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
  /** The origin of its OIDC issuer (`/config.json`); null while unknown. */
  signInOrigin: string | null;
  /** Whether a URL is one of the pages the shell ships. */
  isShellPage(url: string): boolean;
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function isHttp(url: URL): boolean {
  return url.protocol === 'https:' || url.protocol === 'http:';
}

/** Whether a URL is on the sign-in host. */
export function isSignInPage(url: string, trusted: TrustedOrigins): boolean {
  const target = parse(url);
  return !!target && isHttp(target) && target.origin === trusted.signInOrigin;
}

/** Where a top-level navigation or redirect of a tab goes. */
export type Navigation = 'stay' | 'external' | 'block';

export function decideNavigation(url: string, trusted: TrustedOrigins): Navigation {
  if (url === 'about:blank' || trusted.isShellPage(url)) return 'stay';
  const target = parse(url);
  if (!target) return 'block';
  const server = parse(trusted.appUrl)?.origin;
  // A blob: URL carries the origin of the page that made it.
  if (target.protocol === 'blob:') return target.origin === server ? 'stay' : 'block';
  if (!isHttp(target)) return isExternalUrl(url) ? 'external' : 'block';
  if (EXTERNAL_AUTH_HOSTS.some((host) => (target.host + target.pathname).startsWith(host))) return 'external';
  if (target.protocol === 'https:') return 'stay';
  // Plain http only for a server or sign-in host that is served that way.
  return target.origin === server || target.origin === trusted.signInOrigin ? 'stay' : 'external';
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

/** Harmless ones an embedded frame (a video, a hosted WeldApp) also gets, and the sign-in page. */
const EMBEDDABLE_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);

export function allowsPermission(ask: PermissionAsk, trusted: TrustedOrigins): boolean {
  const { permission, requestingUrl, pageUrl } = ask;
  const onAppPage = !pageUrl || isAppPage(pageUrl, trusted.appUrl);
  if (EMBEDDABLE_PERMISSIONS.has(permission)) return onAppPage || isSignInPage(pageUrl, trusted);
  if (!onAppPage || !isAppPage(requestingUrl, trusted.appUrl)) return false;
  return permission !== 'openExternal' || isExternalUrl(ask.externalUrl ?? '');
}
