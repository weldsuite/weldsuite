/**
 * What `init()` (./index.ts) adds for apps that bundle the SDK: rewriting what
 * a batch says about pages (`redactPage`), and turning recording off
 * (`recording: false`). Kept out of the client so the script tag's bundle
 * (`/s.js`, which does neither) doesn't carry them.
 */

import type { PageDescription, PageRedactor } from './client';
import { clampUrl } from './event';
import type { PanelRecorder, RecorderFactory } from './recorder-api';
import { MAX_STRING, MAX_TITLE, type Properties, type WireEvent, type WirePeopleOp } from './wire';

/**
 * The client's `beforeSend` for `redactPage`: rewrites, in each batch, every
 * address and title events carry (url, title, referrer, the first-touch
 * referrer, its domain and landing path, `$quickback`'s page and an inline
 * script's `$source`), and the first touch on profile updates. When the
 * rewrite throws or returns no `{ url, title }`, the page is the site's origin
 * with no title.
 */
export function batchRewriter(
  redact: PageRedactor,
  warn: (...args: unknown[]) => void = () => undefined,
): (events: WireEvent[], people: WirePeopleOp[]) => void {
  const describe = (url: string, title: string): PageDescription => {
    try {
      const out = redact({ url, title });
      if (out && typeof out.url === 'string' && typeof out.title === 'string') return out;
      warn('[weldpanel] redactPage() returned no { url, title }');
    } catch (err) {
      warn('[weldpanel]', err);
    }
    return { url: `${location.origin}/`, title: '' };
  };
  const address = (url: string): string => clampUrl(describe(url, '').url) || `${location.origin}/`;
  const path = (p: string): string => new URL(address(location.origin + p)).pathname.slice(0, MAX_STRING);

  /** `$initial_*` as events and profiles carry them, rewritten; other properties as they are. */
  const firstTouch = (props: Properties): Properties => {
    const out = { ...props };
    // `$direct` (no referrer) is not an address: it stays as it is.
    if (typeof out.$initial_referrer === 'string' && out.$initial_referrer !== '$direct') {
      const u = new URL(address(out.$initial_referrer));
      out.$initial_referrer = (u.origin + u.pathname).slice(0, MAX_STRING);
      out.$initial_referring_domain = u.hostname;
    }
    if (typeof out.$initial_landing_path === 'string') out.$initial_landing_path = path(out.$initial_landing_path);
    return out;
  };

  return (events, people) => {
    for (const e of events) {
      const real = e.url;
      const page = describe(real, e.title || '');
      e.url = clampUrl(page.url) || `${location.origin}/`;
      if (page.title) e.title = page.title.slice(0, MAX_TITLE);
      else delete e.title;
      if (e.referrer) e.referrer = address(e.referrer);
      if (!e.props) continue;
      const props = firstTouch(e.props);
      if (typeof props.$from === 'string') props.$from = path(props.$from);
      // An error in an inline script names the page (without query or hash) as its source.
      if (props.$source === real.split(/[?#]/)[0]) props.$source = new URL(e.url).origin + new URL(e.url).pathname;
      e.props = props;
    }
    for (const op of people) {
      if (op.op === 'set' || op.op === 'set_once') op.props = firstTouch(op.props);
    }
  };
}

/** The recorder `recording: false` passes: nothing is loaded, recorded or sent. */
export const noRecorder: RecorderFactory = (): PanelRecorder => ({
  start: () => undefined,
  stop: () => undefined,
  snapshot: () => Promise.resolve(),
});
