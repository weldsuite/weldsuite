/**
 * @weldsuite/panel-sdk: WeldPanel analytics for websites and web apps.
 *
 *   import { init } from '@weldsuite/panel-sdk';
 *   const panel = init({ token: 'wpk_…' });
 *   panel.track('Signed up', { plan: 'pro' });
 *
 * The script snippet (`/s.js`) is the same client, started from the script
 * tag (./snippet.ts).
 */

import type { PageRedactor, WeldPanel } from './client';
import type { RecorderFactory } from './recorder-api';
import type { VitalsFactory } from './vitals-api';
import { LIB_VERSION } from './event';
import { batchRewriter, noRecorder } from './redact';
import { start } from './start';

export interface InitOptions {
  /** The project token, `wpk_…` (Settings → Install in WeldPanel). */
  token: string;
  /** The collector. Defaults to `https://app.weldsuite.eu`. */
  host?: string;
  /**
   * Where events, the project config and recordings are sent, when that is not `host`: a reverse
   * proxy on your own domain (`https://example.com/wp`, see `@weldsuite/panel-sdk/install`) or a
   * custom collector domain. Defaults to `host`.
   */
  apiHost?: string;
  /** Warn in the console about dropped events and properties. */
  debug?: boolean;
  /**
   * The recording plugin, `createRecorder` from `@weldsuite/panel-sdk/recorder`,
   * to bundle it instead of loading it from the collector when a session is recorded.
   */
  recorder?: RecorderFactory;
  /**
   * `false`: don't send `$webvitals` (Core Web Vitals, one event per page view). On by default; the
   * measuring plugin is loaded from the collector (`/v.js`) unless you pass `vitals`.
   */
  webVitals?: boolean;
  /** The web vitals plugin, `watchVitals` from `@weldsuite/panel-sdk/vitals`, to bundle it instead of loading it. */
  vitals?: VitalsFactory;
  /**
   * Rewrites what events say about pages before they leave the browser: the URL and title, the
   * referrer, the first-touch referrer, domain and landing path, `$quickback`'s page, and the
   * source of an error thrown by an inline script. For apps whose addresses or titles hold what
   * must not be sent (record names, ids, tokens): return the route template, say. It gets an
   * address with an empty title where the event has none (a referrer, which may be another site's
   * address, or a path). Excluded URLs and heatmap page groups still match the real path. If it
   * throws or returns no `{ url, title }`, events carry the site's origin and no title.
   */
  redactPage?: PageRedactor;
  /**
   * `false`: never record sessions or send heatmap backgrounds, whatever the project's settings;
   * the recording plugin is never loaded. Ignores `recorder`.
   */
  recording?: boolean;
}

/**
 * Start collecting for a project. Returns at once; the project's settings are
 * fetched from the collector and calls made in the meantime are kept and run
 * when they arrive. If they can't be loaded, nothing is collected on this page.
 * Where there is no browser (server rendering) the client does nothing.
 */
export function init(options: InitOptions): WeldPanel {
  const redact = options && options.redactPage;
  return start({
    token: options && options.token,
    host: options && options.host,
    apiHost: options && options.apiHost,
    debug: options && options.debug,
    recorder: options && options.recording === false ? noRecorder : options && options.recorder,
    webVitals: options && options.webVitals,
    vitals: options && options.vitals,
    beforeSend: redact
      ? batchRewriter(redact, (...args) => {
          if (options.debug) console.warn(...args);
        })
      : undefined,
  });
}

export type { PageDescription, PageRedactor, WeldPanel } from './client';
export type { PanelRecorder, RecorderFactory, RecorderOptions } from './recorder-api';
export type { Vitals, VitalsFactory } from './vitals-api';
export { buildBatches, buildBatch, type BatchInput } from './batch';
export { normalizeEvent, normalizeGroupOp, normalizePeopleOp, type EventInput, type GroupOpInput, type PeopleOpInput } from './event';
export { LIB_VERSION };
export type {
  ClientConfig,
  DeviceClass,
  EventBatch,
  Properties,
  PropertyValue,
  SystemEventName,
  WireElement,
  WireEvent,
  WireGroupOp,
  WirePeopleOp,
} from './wire';
