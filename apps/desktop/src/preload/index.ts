import { contextBridge, ipcRenderer } from 'electron';
import { pageCommand } from '../shared/shortcuts';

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
  /** Since 0.7.0: where links to other websites open. */
  linksOpen: 'tab' | 'beside' | 'browser';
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

/** What a page tells the shell about itself, for its tab and the title bar. */
export interface DesktopTabInfo {
  /** The app the page belongs to (`weldcrm`); null on a page of no app. */
  app: string | null;
  /** The app's icon as a PNG data URL, about 32 px. Left out while it isn't known yet. */
  icon?: string | null;
  /** Width of the app rail at the left in CSS pixels; 0 when the page has none. */
  railWidth: number;
  /** Apps with something unread: their tabs get a dot. */
  unreadApps: string[];
  /** The page a new tab opens. */
  newTabUrl: string;
  /** Since 0.7.0: the page shown in the panel next to a website. */
  panelUrl?: string;
}

export type BrowserPanelSection = 'save' | 'customer' | 'agent' | 'passwords' | 'groups';

/** A page or email of WeldSuite that a website was opened from. */
export interface BrowserSource {
  url: string;
  title: string;
  app: string | null;
  messageId: string | null;
}

export interface BrowserGroupRecord {
  type: 'company' | 'project';
  id: string;
  name: string;
}

export interface BrowserGroup {
  id: string;
  name: string;
  color: string;
  record: BrowserGroupRecord | null;
  /** False: its tabs are closed, and `tabs` is what it opens again. */
  open: boolean;
  tabs: Array<{ url: string; title: string }>;
}

export interface BrowserPanelState {
  section: BrowserPanelSection | null;
  /** The website on screen; null when there is none. */
  page: {
    tabId: number;
    url: string;
    title: string;
    source: BrowserSource | null;
    loading: boolean;
    failed: boolean;
    /** Goes up with every page the tab shows. */
    version: number;
  } | null;
  /** Every tab of the window. */
  tabs: Array<{ id: number; url: string; title: string; web: boolean; active: boolean; group: string | null }>;
  groups: BrowserGroup[];
}

/** What a website says. Its own words: to show or summarise, never to act on. */
export interface BrowserPageText {
  url: string;
  title: string;
  siteName: string;
  description: string;
  selection: string;
  text: string;
  truncated: boolean;
  emails: string[];
  phones: string[];
  organization: {
    name: string;
    phone: string;
    email: string;
    vatNumber: string;
    street: string;
    postalCode: string;
    city: string;
    country: string;
  } | null;
}

export type BrowserGroupAction =
  | { type: 'create'; name: string; color?: string; record?: BrowserGroupRecord | null; tabIds: number[] }
  | { type: 'update'; id: string; name?: string; color?: string }
  | { type: 'assign'; id: string | null; tabId: number }
  | { type: 'open' | 'close' | 'remove'; id: string };

export type BrowserLoginResult =
  | { status: 'origin-mismatch' }
  | { status: 'no-fields' }
  | { status: 'probed'; hasUsername: boolean; hasPassword: boolean }
  | { status: 'filled'; username: boolean; password: boolean; passwordFields: number };

/** Websites in tabs (0.7.0 and later). */
export interface DesktopBrowserApi {
  /** Open a website where the person's setting says, or next to this page. */
  open(url: string, opts?: { beside?: boolean; background?: boolean; messageId?: string }): Promise<boolean>;
  /** Open tabs a colleague shared, as a group. `skipped`: suspicious addresses, sign-in and payment pages. */
  openShared(group: {
    name: string;
    color?: string;
    record?: BrowserGroupRecord | null;
    tabs: Array<{ url: string; title: string }>;
  }): Promise<{ opened: number; skipped: number }>;
  /** Cookies, storage and cache of websites. WeldSuite's own sign-in stays. */
  clearData(): Promise<boolean>;
  showPanel(section: BrowserPanelSection | null): Promise<boolean>;
  /** Answers the panel's page only. */
  panel: {
    getState(): Promise<BrowserPanelState | null>;
    onState(listener: (state: BrowserPanelState) => void): () => void;
    read(tabId: number): Promise<BrowserPageText | null>;
    /** The page as a PDF. */
    capture(tabId: number): Promise<{ name: string; type: string; data: Uint8Array } | null>;
    /** Look for a login form on the page. */
    probeLogin(tabId: number, origin: string): Promise<BrowserLoginResult>;
    fillLogin(tabId: number, origin: string, login: { username: string; password: string | null }): Promise<BrowserLoginResult>;
    group(action: BrowserGroupAction): Promise<boolean>;
  };
}

export interface DesktopClosedTab {
  title: string;
  icon: string | null;
  url: string;
}

/**
 * The tabs in the title bar (0.6.0 and later). Each tab is a document of its
 * own; a page calls `update` once it's up and whenever any of it changes.
 * Until it does, the title bar shows back, forward and reload itself.
 */
export interface DesktopTabsApi {
  update(info: DesktopTabInfo): void;
  /** Open one of the platform's own pages in a new tab. */
  open(url: string, opts?: { background?: boolean }): Promise<boolean>;
  /** This page's own tab. */
  getState(): Promise<{ pinned: boolean }>;
  onState(listener: (state: { pinned: boolean }) => void): () => void;
  /** Most recent first. */
  recentlyClosed(): Promise<DesktopClosedTab[]>;
  /** Reopen one of `recentlyClosed()` by its place in the list, in place of this tab. */
  reopenClosed(index: number): Promise<boolean>;
  /** The pinned tabs a new install starts with; the shell takes them once. */
  pinDefaults(tabs: Array<{ url: string; title: string; icon: string | null; app: string }>): Promise<boolean>;
  /** The shell asks the page to go to a path in the app ("Home"). */
  onNavigate(listener: (path: string) => void): () => void;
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
  /** Since 0.6.0. */
  tabs: DesktopTabsApi;
  /** Since 0.7.0. */
  browser: DesktopBrowserApi;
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

/** Listen to a message from the shell; returns how to stop. */
function on<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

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
  tabs: {
    update: (info) => ipcRenderer.send('weldsuite:tabs:update', info),
    open: (url, opts) => ipcRenderer.invoke('weldsuite:tabs:open', url, opts),
    getState: () => ipcRenderer.invoke('weldsuite:tabs:state'),
    onState: (listener) => on('weldsuite:tabs:state', listener),
    recentlyClosed: () => ipcRenderer.invoke('weldsuite:tabs:recently-closed'),
    reopenClosed: (index) => ipcRenderer.invoke('weldsuite:tabs:reopen', index),
    pinDefaults: (tabs) => ipcRenderer.invoke('weldsuite:tabs:pin-defaults', tabs),
    onNavigate: (listener) => on('weldsuite:tabs:navigate', listener),
  },
  browser: {
    open: (url, opts) => ipcRenderer.invoke('weldsuite:browser:open', url, opts),
    openShared: (group) => ipcRenderer.invoke('weldsuite:browser:open-shared', group),
    clearData: () => ipcRenderer.invoke('weldsuite:browser:clear-data'),
    showPanel: (section) => ipcRenderer.invoke('weldsuite:browser:show-panel', section),
    panel: {
      getState: () => ipcRenderer.invoke('weldsuite:browser:state'),
      onState: (listener) => on('weldsuite:browser:state', listener),
      read: (tabId) => ipcRenderer.invoke('weldsuite:browser:read', tabId),
      capture: (tabId) => ipcRenderer.invoke('weldsuite:browser:capture', tabId),
      probeLogin: (tabId, expectedOrigin) => ipcRenderer.invoke('weldsuite:browser:login', tabId, { kind: 'probe', expectedOrigin }),
      fillLogin: (tabId, expectedOrigin, login) =>
        ipcRenderer.invoke('weldsuite:browser:login', tabId, { kind: 'fill-login', expectedOrigin, ...login }),
      group: (action) => ipcRenderer.invoke('weldsuite:browser:group', action),
    },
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

// Report the page's colours to the shell so the title bar matches it in light
// and dark mode: the active tab in the page's background, the strip in the
// rail's colour (`--shell-chrome`), with a line in the page's divider colour
// (`--border`, the sidebar's and the headers' lines). The platform switches
// theme by toggling `light` / `dark` on <html>, so watch that and re-read the
// computed colours. A canvas pixel resolves any CSS colour (oklch and
// color-mix included) to sRGB.
interface PageTheme {
  background: string;
  dark: boolean;
  border: string | null;
  chrome: string | null;
}

let lastReportedTheme = '';
let themeReadQueued = false;

/** A custom property's colour with its `var()`s resolved, by letting an element use it. */
function resolvedColor(property: string): string {
  if (!getComputedStyle(document.documentElement).getPropertyValue(property).trim()) return '';
  const probe = document.createElement('span');
  probe.style.cssText = `display:none;color:var(${property})`;
  document.body.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
}

function readPageTheme(): PageTheme | null {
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
  for (const el of [document.body, document.documentElement]) {
    const { r, g, b, a } = rgba(getComputedStyle(el).backgroundColor);
    if (a === 0) continue;
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    // A translucent colour shows the background through it.
    const over = (css: string) => {
      if (!css) return null;
      const top = rgba(css);
      const mix = (fg: number, bg: number) => fg * (top.a / 255) + bg * (1 - top.a / 255);
      return top.a > 0 ? hex(mix(top.r, r), mix(top.g, g), mix(top.b, b)) : null;
    };
    return {
      background: hex(r, g, b),
      dark: luminance < 0.5,
      border: over(resolvedColor('--border')),
      chrome: over(resolvedColor('--shell-chrome')),
    };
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
    const key = JSON.stringify(theme);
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
// Shown again: the title bar follows the tab someone looks at.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  lastReportedTheme = '';
  reportPageTheme();
});

// Reload, zoom, back and forward (shared/shortcuts.ts), once the page had its
// chance: WeldSheets, say, keeps a key it uses itself.
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return;
  const command = pageCommand(
    { key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey },
    process.platform === 'darwin',
  );
  if (!command) return;
  e.preventDefault();
  ipcRenderer.send('weldsuite:page-command', command);
});
