import { publicEnv } from '@/lib/runtime-config';
/**
 * Public link of a booking page.
 *
 * Guests book on a public booking portal (route `/[workspace]/[slug]`), never
 * in the platform: the platform sends anonymous visitors to the login screen,
 * so the link is never built from `window.location.origin`. The portal is
 * whatever this install names in `VITE_BOOKING_PORTAL_URL` (`/config.json`'s
 * `env`, the chart's `config.publicEnv`); without one there is no public link
 * to hand out.
 */

/** Drops every trailing slash with a single scan. */
const stripTrailingSlashes = (url: string) => {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end--;
  return url.slice(0, end);
};

/** Booking portal origin (no trailing slash), or null when this install names none. */
export function getBookingPortalUrl(): string | null {
  const configured = publicEnv('VITE_BOOKING_PORTAL_URL')?.trim();
  return configured ? stripTrailingSlashes(configured) : null;
}

/** Full public link of a booking page (`<portal>/<workspace-slug>/<page-slug>`), or null without a portal. */
export function buildBookingPageUrl(workspaceSlug: string, pageSlug: string): string | null {
  const portal = getBookingPortalUrl();
  return portal ? `${portal}/${workspaceSlug}/${pageSlug}` : null;
}
