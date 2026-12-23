/**
 * Reading an RSS/Atom feed trigger. The server checks the same things
 * (`feed_url` in rust/crates/connect-domain/src/feeds.rs, `validate_feed` in
 * rust/modules/connect/src/mvp.rs).
 */

import type { FeedItems } from '@weldsuite/app-api-client/schemas/weldconnect';

export interface FeedSettings {
  feedUrl: string;
  feedItems: FeedItems;
}

/** A feed's address if it can be used: http(s), without a user name or password. */
export function parseFeedUrl(text: string | null | undefined): URL | null {
  const trimmed = text?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const web = url.protocol === 'http:' || url.protocol === 'https:';
    return web && url.host && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/** The settings, which are on the trigger itself or under its `config`. */
export function readFeedSettings(trigger: Record<string, unknown> | null | undefined): FeedSettings {
  const config = trigger?.config as Record<string, unknown> | undefined;
  const feedUrl = trigger?.feedUrl ?? config?.feedUrl;
  const feedItems = trigger?.feedItems ?? config?.feedItems;
  return {
    feedUrl: typeof feedUrl === 'string' ? feedUrl : '',
    feedItems: feedItems === 'new_and_updated' ? 'new_and_updated' : 'new',
  };
}

interface FeedErrorStrings {
  invalid_url: string;
  unreachable: string;
  /** `… {status}` */
  http_status: string;
  too_large: string;
  not_a_feed: string;
  unknown: string;
}

/** The server's code for a feed it could not read (`http_status:404`), in words. */
export function feedErrorMessage(code: string, strings: FeedErrorStrings): string {
  const [kind, status = ''] = code.split(':');
  if (!Object.hasOwn(strings, kind)) return strings.unknown;
  return strings[kind as keyof FeedErrorStrings].replace('{status}', status);
}
