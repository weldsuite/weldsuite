import { app, session, type Session } from 'electron';
import { readIcon } from './tab-session';
import { parseWebUrl } from './web-pages';

/**
 * The session websites get: their own cookies and storage, apart from
 * WeldSuite's, so no site ever sees the app's sign-in, and "Clear browsing
 * data" never signs anyone out of WeldSuite.
 */
const PARTITION = 'persist:web';
const MAX_ICON_BYTES = 256 * 1024;
const MAX_ICON_TRIES = 3;

/** What a site may do without asking. Everything else (camera, location, notifications…) it can't. */
const ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write']);

let ready: Session | null = null;

/** A plain Chrome's name: sites turn away browsers they don't know, and needn't learn which app this is. */
export function plainUserAgent(userAgent: string): string {
  return userAgent
    .split(' ')
    .filter((token) => !token.includes('/') || /^(?:Mozilla|AppleWebKit|Chrome|Safari)\//.test(token))
    .join(' ');
}

/** `mayOpenApp`: whether the page may hand a `mailto:` or `tel:` link to the system right now. */
export function webSession(mayOpenApp: (contents: Electron.WebContents | null) => boolean): Session {
  if (ready) return ready;
  const web = session.fromPartition(PARTITION);
  web.setUserAgent(plainUserAgent(app.userAgentFallback));
  web.setPermissionCheckHandler((_contents, permission) => ALLOWED.has(permission));
  web.setPermissionRequestHandler((contents, permission, answer, details) => {
    if (permission === 'openExternal') {
      const url = 'externalURL' in details ? (details.externalURL ?? '') : '';
      answer(/^(?:mailto|tel):/i.test(url) && mayOpenApp(contents));
      return;
    }
    answer(ALLOWED.has(permission));
  });
  ready = web;
  return web;
}

export async function clearWebData(): Promise<void> {
  const web = session.fromPartition(PARTITION);
  await Promise.all([web.clearStorageData(), web.clearCache(), web.clearAuthCache()]);
}

/** The first of a site's icons that draws, as a PNG data URL. `draw` runs in the site's own process. */
export async function siteIcon(
  web: Session,
  urls: readonly string[],
  draw: (base64: string, type: string) => Promise<unknown>,
): Promise<string | null> {
  for (const url of urls.filter(parseWebUrl).slice(0, MAX_ICON_TRIES)) {
    try {
      const response = await web.fetch(url, { signal: AbortSignal.timeout(10_000) });
      const bytes = response.ok ? await readUpTo(response, MAX_ICON_BYTES) : null;
      if (!bytes) continue;
      const type = response.headers.get('content-type') ?? '';
      const icon = readIcon(await draw(bytes.toString('base64'), /^image\/[\w.+-]+/.exec(type)?.[0] ?? 'image/png'));
      if (icon) return icon;
    } catch {
      // The next one, or the globe.
    }
  }
  return null;
}

/** A response's bytes; null when there are more than `max`. */
export async function readUpTo(response: Response, max: number): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) return null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}
