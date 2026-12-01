import { contextBridge, ipcRenderer } from 'electron';

export interface DesktopSource {
  id: string;
  name: string;
  displayId: string;
  thumbnailDataUrl: string;
  appIconDataUrl: string | null;
}

export interface DesktopSettings {
  autoLaunch: boolean;
  startMinimized: boolean;
  closeToTray: boolean;
  notificationsEnabled: boolean;
  hardwareAcceleration: boolean;
}

export interface SettingsApi {
  get(): Promise<DesktopSettings>;
  set(partial: Partial<DesktopSettings>): Promise<{ settings: DesktopSettings; restartRequired: Array<keyof DesktopSettings> }>;
  defaults(): Promise<DesktopSettings>;
}

/** The page the browser shows once it is back from the provider, in the app's language. */
export interface OidcSignInPageText {
  lang: string;
  successTitle: string;
  successBody: string;
  failureTitle: string;
  failureBody: string;
}

/** How one sign-in through the system browser ended. */
export type OidcSignInOutcome =
  | { status: 'callback'; callbackUrl: string }
  | { status: 'cancelled' }
  | { status: 'timeout' }
  | { status: 'failed'; reason: 'invalid_request' | 'unknown_sign_in' | 'browser' | 'listener' };

/**
 * Sign-in on the OIDC editions through the system browser and a loopback
 * redirect (RFC 8252, docs/auth-handoff.md). The page builds the
 * authorization request and redeems the code; the shell only listens on
 * 127.0.0.1 and opens the browser. Answers the app's own origin only.
 */
export interface OidcSignInApi {
  /** Open a one-shot listener; its `redirectUri` goes into the authorization request. */
  start(): Promise<{ id: string; redirectUri: string }>;
  /** Open the authorization request in the system browser and wait for it to come back. */
  authorize(opts: { id: string; url: string; page?: OidcSignInPageText }): Promise<OidcSignInOutcome>;
  /** Stop waiting; `authorize` then resolves as cancelled. */
  cancel(id: string): Promise<boolean>;
}

export interface WeldsuiteDesktopApi {
  readonly isDesktop: true;
  readonly platform: NodeJS.Platform;
  /** `windowsStore`: installed from the Microsoft Store (0.4.0 and later). */
  getAppInfo(): Promise<{ platform: NodeJS.Platform; version: string; appUrl: string; deepLinkScheme: string; windowsStore?: boolean }>;
  getDesktopSources(opts?: {
    types?: Array<'screen' | 'window'>;
    thumbnailSize?: { width: number; height: number };
  }): Promise<DesktopSource[]>;
  setBadgeCount(count: number): Promise<boolean>;
  showNotification(opts: {
    title: string;
    body?: string;
    silent?: boolean;
    actionUrl?: string;
  }): Promise<boolean>;
  flashFrame(flag: boolean): Promise<void>;
  openExternal(url: string): Promise<boolean>;
  /** Since 0.3.0. */
  oidcSignIn: OidcSignInApi;
  reloadApp(): Promise<boolean>;
  /** Since 0.3.0: open the shell's "Change server…" window, where the person picks the server. */
  openServerSettings(): Promise<boolean>;
  relaunch(): Promise<boolean>;
  settings: SettingsApi;
  onDeepLink(listener: (url: string) => void): () => void;
  onNotificationClick(listener: (payload: { actionUrl?: string }) => void): () => void;
  /**
   * Register the screen-share source picker.
   *
   * The shell calls `handler` when the page requests display media on a
   * platform with no OS picker, and waits for it to resolve with the id of the
   * chosen source — or `null` to cancel, which makes `getDisplayMedia` reject.
   *
   * While no handler is registered the shell denies screen-share requests
   * outright, so mount this once, high in the tree. Only one handler is
   * active at a time; registering a second replaces the first.
   */
  onSelectSource(handler: (sources: DesktopSource[]) => Promise<string | null> | string | null): () => void;
}

type SourceHandler = (sources: DesktopSource[]) => Promise<string | null> | string | null;

// Single active picker, dispatched to by one permanent IPC listener. Holding
// the handler in a variable (rather than adding an `ipcRenderer.on` per
// registration) means a re-register genuinely replaces the old picker instead
// of leaving two racing to answer the same request.
let activeSourceHandler: SourceHandler | null = null;

ipcRenderer.on('weldsuite:select-desktop-source', async (
  _event: Electron.IpcRendererEvent,
  payload: { requestId: number; sources: DesktopSource[] },
) => {
  let sourceId: string | null = null;
  try {
    sourceId = (await activeSourceHandler?.(payload.sources)) ?? null;
  } catch (err) {
    console.error('[weldsuite-desktop] source picker threw, cancelling:', err);
    sourceId = null;
  }
  // Always reply. A missing reply would leave the capture request hanging in
  // main until its timeout, with the app frozen behind a permission prompt
  // that never resolves.
  ipcRenderer.send('weldsuite:source-picker-result', { requestId: payload.requestId, sourceId });
});

const api: WeldsuiteDesktopApi = {
  isDesktop: true,
  platform: process.platform,
  getAppInfo: () => ipcRenderer.invoke('weldsuite:app-info'),
  getDesktopSources: (opts) => ipcRenderer.invoke('weldsuite:get-desktop-sources', opts ?? {}),
  setBadgeCount: (count) => ipcRenderer.invoke('weldsuite:set-badge-count', count),
  showNotification: (opts) => ipcRenderer.invoke('weldsuite:show-notification', opts),
  flashFrame: (flag) => ipcRenderer.invoke('weldsuite:flash-frame', flag),
  openExternal: (url) => ipcRenderer.invoke('weldsuite:open-external', url),
  oidcSignIn: {
    start: () => ipcRenderer.invoke('weldsuite:oidc-sign-in:start'),
    authorize: (opts) => ipcRenderer.invoke('weldsuite:oidc-sign-in:authorize', opts),
    cancel: (id) => ipcRenderer.invoke('weldsuite:oidc-sign-in:cancel', id),
  },
  reloadApp: () => ipcRenderer.invoke('weldsuite:reload-app'),
  openServerSettings: () => ipcRenderer.invoke('weldsuite:open-server-settings'),
  relaunch: () => ipcRenderer.invoke('weldsuite:relaunch'),
  settings: {
    get: () => ipcRenderer.invoke('weldsuite:settings:get'),
    set: (partial) => ipcRenderer.invoke('weldsuite:settings:set', partial),
    defaults: () => ipcRenderer.invoke('weldsuite:settings:defaults'),
  },
  onDeepLink: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, url: string) => listener(url);
    ipcRenderer.on('weldsuite:deep-link', handler);
    return () => ipcRenderer.removeListener('weldsuite:deep-link', handler);
  },
  onNotificationClick: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { actionUrl?: string },
    ) => listener(payload ?? {});
    ipcRenderer.on('weldsuite:notification-click', handler);
    return () => ipcRenderer.removeListener('weldsuite:notification-click', handler);
  },
  onSelectSource: (handler) => {
    activeSourceHandler = handler;
    ipcRenderer.send('weldsuite:source-picker-ready', true);
    return () => {
      // Only tear down if this handler is still the active one — under React's
      // StrictMode double-mount the old cleanup runs *after* the replacement
      // registers, and an unconditional clear would leave the shell believing
      // no picker exists.
      if (activeSourceHandler !== handler) return;
      activeSourceHandler = null;
      ipcRenderer.send('weldsuite:source-picker-ready', false);
    };
  },
};

contextBridge.exposeInMainWorld('weldsuiteDesktop', api);

// Report the page background to the shell so the titlebar strip above the app
// matches it in light and dark mode, with a line under it in the page's
// divider colour (`--border`, the sidebar's and the headers' lines). The
// platform switches theme by toggling `light` / `dark` on <html>, so watch
// that and re-read the computed colours. A canvas pixel resolves any CSS
// colour (oklch included) to sRGB.
let lastReportedTheme = '';
let themeReadQueued = false;

function readPageTheme(): { background: string; dark: boolean; border: string | null } | null {
  if (!document.body) return null;
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const rgba = (css: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = 'rgba(0, 0, 0, 0)';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a };
  };
  const hex = (...channels: number[]) =>
    `#${channels.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
  const borderCss = getComputedStyle(document.documentElement).getPropertyValue('--border').trim();
  for (const el of [document.body, document.documentElement]) {
    const { r, g, b, a } = rgba(getComputedStyle(el).backgroundColor);
    if (a === 0) continue;
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    // A translucent divider shows the background through it.
    let border: string | null = null;
    if (borderCss) {
      const line = rgba(borderCss);
      const mix = (fg: number, bg: number) => fg * (line.a / 255) + bg * (1 - line.a / 255);
      if (line.a > 0) border = hex(mix(line.r, r), mix(line.g, g), mix(line.b, b));
    }
    return { background: hex(r, g, b), dark: luminance < 0.5, border };
  }
  return null;
}

function reportPageTheme() {
  if (themeReadQueued) return;
  themeReadQueued = true;
  requestAnimationFrame(() => {
    themeReadQueued = false;
    const theme = readPageTheme();
    if (!theme) return;
    const key = `${theme.background}:${theme.dark}:${theme.border}`;
    if (key === lastReportedTheme) return;
    lastReportedTheme = key;
    ipcRenderer.send('weldsuite:page-theme', theme);
  });
}

window.addEventListener('DOMContentLoaded', () => {
  const observer = new MutationObserver(reportPageTheme);
  const watched = { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] };
  observer.observe(document.documentElement, watched);
  if (document.body) observer.observe(document.body, watched);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', reportPageTheme);
  reportPageTheme();
});
window.addEventListener('load', reportPageTheme);

// Alt+Left / Alt+Right browser-style shortcuts — route to the shell.
window.addEventListener('keydown', (e) => {
  if (!e.altKey) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); ipcRenderer.invoke('weldsuite:nav-back'); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); ipcRenderer.invoke('weldsuite:nav-forward'); }
});
