import { withAdSource } from '@/lib/ad-source';
import { sameOriginPath } from './same-origin-path';

/**
 * Where a sign-in or sign-up page goes on to afterwards. Only paths on this
 * origin; anything else lands on the dashboard.
 */
export function returnPath(): string {
  if (typeof window === 'undefined') return '/';
  const params = new URLSearchParams(window.location.search);
  // `callbackUrl` is what the app shell sends a signed-out visitor with.
  const path = sameOriginPath(params.get('callbackUrl') ?? params.get('redirect_url'));
  // A new customer from an ad lands on `/`: the ad goes along to onboarding.
  return path === '/' ? withAdSource(path, window.location.search) : path;
}
