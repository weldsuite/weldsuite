/**
 * Starting a client: what `init()` (./index.ts) and the script tag
 * (./snippet.ts) share. `init()` adds what only bundling apps use (the page
 * rewrite), so the script tag's bundle doesn't carry it.
 */

import { createClient, type ClientOptions, type WeldPanel } from './client';
import { DEFAULT_HOST, fetchConfig } from './config';
import { LIB_VERSION } from './event';
import { trimTrailingSlashes } from './host';

/** The client's options, with the collector and the API host optional. */
export type StartOptions = Omit<ClientOptions, 'host' | 'apiHost'> & { host?: string; apiHost?: string };

const noop = (): void => undefined;
const none = (): null => null;

/** What `init()` returns where there is no browser (server rendering): it does nothing. */
const inert: WeldPanel = {
  version: LIB_VERSION,
  track: noop,
  identify: noop,
  reset: noop,
  people: { set: noop, set_once: noop, unset: noop, increment: noop },
  consent: { grant: noop, revoke: noop },
  register: noop,
  registerOnce: noop,
  unregister: noop,
  group: noop,
  groups: { set: noop, set_once: noop, unset: noop },
  resetGroups: noop,
  getDistinctId: none,
  getSessionId: none,
  optOut: noop,
  optIn: noop,
  flush: () => Promise.resolve(),
};

/**
 * Start collecting for a project. Returns at once; the project's settings are
 * fetched from the collector and calls made in the meantime are kept and run
 * when they arrive. If they can't be loaded, nothing is collected on this page.
 */
export function start(options: StartOptions): WeldPanel {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !options || !options.token) return inert;
  const host = trimTrailingSlashes(options.host || DEFAULT_HOST);
  // A relative `apiHost` (`/wp`) is the site's own origin.
  const apiHost = trimTrailingSlashes(options.apiHost ? new URL(options.apiHost, location.href).href : host);
  const client = createClient({ ...options, host, apiHost });
  fetchConfig(apiHost, options.token).then(client.start, client.fail);
  return client.api;
}
