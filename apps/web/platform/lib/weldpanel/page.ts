/**
 * What WeldPanel hears about a page of the platform: its route template, never
 * the address bar or the tab title. Both name what is a workspace's own data:
 * the workspace's slug (`/w/acme/…`), record ids, search terms and tokens in
 * the address (`/s/<share token>`, `?code=` on OAuth returns), record names in
 * the title (`Acme Industries · Companies · WeldCRM`).
 */

import type { PageDescription } from '@weldsuite/panel-sdk';
import { parseWorkspacePath } from '@/lib/workspace-url';

/** The route template a bare platform path matches (`/weldcrm/companies/$companyId`), or null for none. */
export type RouteTemplateOf = (pathname: string) => string | null;

/** `value` without the slashes it ends in. */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end--;
  return value.slice(0, end);
}

/**
 * The router's template as a path people read: `$companyId` becomes
 * `:companyId`, a splat (`$`) becomes `*`, and the index routes' trailing
 * slash goes (`/weldcrm/` is `/weldcrm`).
 */
export function readableTemplate(template: string): string {
  const path = trimTrailingSlashes(
    template
      .split('/')
      .map((segment) => (segment === '$' ? '*' : segment.replace(/^\$/, ':')))
      .join('/'),
  );
  return path.startsWith('/') ? path : `/${path}`;
}

/**
 * The page as events describe it. A platform page is its route template, with
 * no query or hash and the template as its title; an address on another site
 * (a referrer) keeps only its origin. A path no route matches is `/*`.
 */
export function panelPage(url: string, routeTemplateOf: RouteTemplateOf, origin: string = location.origin): PageDescription {
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return { url: `${origin}/`, title: '' };
  }
  if (parsed.origin !== origin) return { url: `${parsed.origin}/`, title: '' };
  const bare = parseWorkspacePath(parsed.pathname)?.rest ?? parsed.pathname;
  let template: string | null = null;
  try {
    template = routeTemplateOf(bare);
  } catch {
    template = null;
  }
  const path = template ? readableTemplate(template) : '/*';
  return { url: `${origin}${path}`, title: path };
}
