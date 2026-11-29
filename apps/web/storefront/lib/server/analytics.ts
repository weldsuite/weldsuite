/**
 * WeldPanel on a shop: the merchant's project key (`settings.analytics`) and
 * the collector its script loads from. A site may name its own collector
 * (`collectorUrl`, e.g. a custom collection domain); otherwise the install's
 * (`PANEL_COLLECTOR_URL`, the renderer's config). The theme editor sets only
 * the key.
 */

import type { SiteSettings } from '@weldsuite/storefront-theme';
import type { ShopPayload } from '../payload';
import { withoutTrailingSlashes } from '../seo';

/** A WeldPanel collector address when it is http(s): its origin and path, without trailing slashes. */
export function collectorAddress(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin + withoutTrailingSlashes(url.pathname) : null;
  } catch {
    return null;
  }
}

/** What the page needs to load WeldPanel, or null when the shop doesn't use it or no collector is known. */
export function shopAnalytics(settings: SiteSettings, installCollector: string | null): ShopPayload['analytics'] {
  const projectKey = settings.analytics?.weldpanelProjectKey?.trim();
  if (!projectKey) return null;
  const collectorUrl = collectorAddress(settings.analytics?.collectorUrl) ?? installCollector;
  return collectorUrl ? { projectKey, collectorUrl, banner: settings.cookieBanner } : null;
}
