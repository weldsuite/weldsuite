import { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, nativeImage, nativeTheme, desktopCapturer, session, webContents, Notification, net } from 'electron';
import electronUpdater from 'electron-updater';
const { autoUpdater } = electronUpdater;
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadSettings, saveSettings, loadSettingsSync, getSettings, applySettings, DEFAULT_SETTINGS, type DesktopSettings } from './settings';
import { PANEL_SECTIONS, type TitlebarTheme } from '../shared/shell-state';
import type { ShellCommand } from '../shared/shortcuts';
import { TITLEBAR_HEIGHT } from './areas';
import { Browser } from './browser';
import { isAppPage, linkFromPage, linkInPage, tabForLink } from './links';
import {
  LoopbackSignIn,
  checkAuthorizationRequest,
  issuerFromRuntimeConfig,
  readPageText,
  type LoopbackOutcome,
} from './loopback-sign-in';
import { allowsPermission, decideNavigation, type TrustedOrigins } from './origins';
import {
  DEFAULT_SERVER,
  checkServer,
  readStoredServer,
  resolveServer,
  serverFilePath,
  serverHost,
  writeStoredServer,
  type FetchLike,
  type ServerChoice,
} from './server';
import { iconFile, type IconUse } from './icons';
import { menuBar } from './menus';
import { ShellWindow, type ClosedTab, type ShellHost, type Tab } from './shell-window';
import { shellText, type ShellString } from './strings';
import {
  readAppCode,
  readIcon,
  readSavedTab,
  readSession,
  sessionFilePath,
  visibleBounds,
  writeSession,
  type SavedWindow,
} from './tab-session';
import { ClosedTabs } from './tabs';
import { CHROME_THEMES, readPageTheme, sameTheme } from './theme';
import { scheduleUpdateChecks } from './update-checks';

process.on('uncaughtException', (err) => {
  console.error('[weldsuite-desktop] uncaughtException:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[weldsuite-desktop] unhandledRejection:', reason);
});

// Dev runs get their own profile. The installed app and `pnpm dev` are both
// named "desktop", so they would share ~/Library/Application Support/desktop:
// the single-instance lock then makes the dev shell quit while the installed
// app is open, and the two would overwrite each other's session and settings.
if (process.env.NODE_ENV === 'development') {
  app.setPath('userData', path.join(app.getPath('appData'), 'desktop-dev'));
}

// Read settings synchronously BEFORE app.whenReady() so we can honour the
// `hardwareAcceleration` flag — it must be disabled pre-ready or it's a no-op.
// Wrapped defensively: any failure here falls back to defaults (hw-accel on)
// rather than crashing the process.
try {
  const earlySettings = loadSettingsSync();
  if (!earlySettings.hardwareAcceleration) {
    app.disableHardwareAcceleration();
  }
} catch (err) {
  console.error('[weldsuite-desktop] failed to load early settings:', err);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Where resources/ is: next to the asar once packaged, in the project in dev. */
const RESOURCES = app.isPackaged ? process.resourcesPath : path.join(__dirname, '../../resources');

// The server the app view loads (server.ts): WeldSuite EU unless "Change
// server…" picked another, or DESKTOP_APP_URL names one. Read once the app is
// ready (userData), then changed only by the "Change server…" window.
let server: ServerChoice = { url: DEFAULT_SERVER, fromEnvironment: false };

function appUrl(): string {
  return server.url;
}

function readServerChoice(): ServerChoice {
  return resolveServer({
    environment: process.env.DESKTOP_APP_URL,
    stored: readStoredServer(serverFilePath(app.getPath('userData'))),
    development: process.env.NODE_ENV === 'development',
  });
}

function text(key: ShellString, values?: Record<string, string>): string {
  return shellText(app.getLocale(), key, values);
}

const DEEP_LINK_SCHEME = 'weldsuite';
const HELP_URL = 'https://help.weldsuite.eu';

/**
 * Installed from the Microsoft Store (an MSIX package, ADR FE-023). The Store
 * signs and updates it, so it doesn't read the update feed on
 * downloads.weldsuite.eu, and its `weldsuite://` handler is in the package's
 * manifest rather than the registry.
 */
const STORE_BUILD = process.windowsStore === true;

// How long the app gets to answer a screen-share source request before we
// deny it. Generous — the user is reading a grid of window thumbnails — but
// bounded, so a wedged renderer can't leave the capture request hanging.
const SOURCE_PICKER_TIMEOUT_MS = 120_000;

// The title bar follows the page's colours (theme.ts), whichever tab reported
// them last: the tabs share one light or dark setting.
let chromeTheme: TitlebarTheme | null = null;

function currentTheme(): TitlebarTheme {
  chromeTheme ??= nativeTheme.shouldUseDarkColors ? CHROME_THEMES.dark : CHROME_THEMES.light;
  return chromeTheme;
}

const windows = new Set<ShellWindow>();
/** The window shortcuts from outside (the tray, a notification, a link) act on. */
let lastFocused: ShellWindow | null = null;
let tray: Tray | null = null;
let serverWindow: BrowserWindow | null = null;
let isQuitting = false;

let pickerRequestSeq = 0;

// The sign-in waiting in the system browser (OIDC editions; one at a time),
// with the issuer origin the app's /config.json named when it started.
let browserSignIn: LoopbackSignIn | null = null;
let browserSignInIssuer: string | null = null;
/** The tab that started it. */
let browserSignInTab: Tab | null = null;

/**
 * The OIDC issuer's origin, read by this process from the app's own
 * `/config.json`. Null when it can't be read or names no OIDC issuer.
 */
async function readIssuerOrigin(): Promise<string | null> {
  try {
    const response = await net.fetch(new URL('/config.json', appUrl()).toString());
    if (!response.ok) return null;
    return issuerFromRuntimeConfig(await response.json());
  } catch {
    return null;
  }
}

function trustedOrigins(): TrustedOrigins {
  return { appUrl: appUrl(), isShellPage };
}

/** Whether a URL is one of the pages the shell ships. */
function isShellPage(url: string): boolean {
  return (['titlebar', 'server', 'offline', 'menu'] as const).some((page) => isShellPageNamed(url, page));
}

function currentWindow(): ShellWindow | null {
  if (lastFocused && windows.has(lastFocused)) return lastFocused;
  return [...windows][0] ?? null;
}

function allTabs(): Tab[] {
  return [...windows].flatMap((window) => [...window.tabs.all]);
}

type IpcEvent = Electron.IpcMainInvokeEvent | Electron.IpcMainEvent;

/** The URL of the frame a message came from, when it is its page's main frame; else empty. */
function senderUrl(event: IpcEvent): string {
  const frame = event.senderFrame;
  return frame && frame === event.sender.mainFrame ? frame.url : '';
}

/** Whether a message came from the app's own page. */
function fromApp(event: IpcEvent): boolean {
  return isAppPage(senderUrl(event), appUrl());
}

function tabOf(event: IpcEvent): Tab | null {
  return allTabs().find((tab) => tab.kind === 'app' && tab.view?.webContents === event.sender) ?? null;
}

/**
 * The tab a message came from, when it shows the app's own page. The
 * can't-reach page has the bridge too, so that alone proves nothing.
 */
function appTabOf(event: IpcEvent): Tab | null {
  return fromApp(event) ? tabOf(event) : null;
}

/** The tab a message came from, when it shows the app or the can't-reach page: for the keyboard and the title bar. */
function shownTabOf(event: IpcEvent): Tab | null {
  return fromApp(event) || isOfflinePage(senderUrl(event)) ? tabOf(event) : null;
}

/** The window whose title bar a message came from. */
function titlebarOf(event: IpcEvent): ShellWindow | null {
  if (!isShellPageNamed(senderUrl(event), 'titlebar')) return null;
  return [...windows].find((window) => window.titlebar === event.sender) ?? null;
}

/**
 * A page the shell ships (renderer/), by its folder: from Vite's dev server
 * under `pnpm dev`, else from the app's files.
 */
function shellPageUrl(page: 'titlebar' | 'server' | 'offline' | 'menu', query: Record<string, string> = {}): string {
  const url = process.env.ELECTRON_RENDERER_URL
    ? new URL(`${process.env.ELECTRON_RENDERER_URL}/${page}/index.html`)
    : pathToFileURL(path.join(__dirname, `../renderer/${page}/index.html`));
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.toString();
}

/** Whether a URL is the shell's page of that name, whatever its query. */
function isShellPageNamed(url: string, name: 'titlebar' | 'server' | 'offline' | 'menu'): boolean {
  try {
    const page = new URL(shellPageUrl(name));
    const candidate = new URL(url);
    return candidate.protocol === page.protocol && candidate.host === page.host && candidate.pathname === page.pathname;
  } catch {
    return false;
  }
}

/** Whether a URL is the shell's can't-reach page. */
function isOfflinePage(url: string): boolean {
  return isShellPageNamed(url, 'offline');
}

// Electron's fetch for the server check: the session's proxy and certificates.
// S5144 reviewed: the URL is `<origin>/config.json` for a server the person
// typed into "Change server…" themselves (that's the feature), on their own
// machine, and checkServer only passes an origin normaliseServerAddress
// accepted: https, or http on a loopback host, no credentials, no redirects.
const netFetch: FetchLike = (url, init) => net.fetch(url, init); // NOSONAR: S5144 reviewed, see above

/** End the sign-in waiting in the browser: its page is gone, or another replaced it. */
function cancelBrowserSignIn() {
  browserSignIn?.cancel();
  browserSignIn = null;
  browserSignInIssuer = null;
  browserSignInTab = null;
}

console.log('[weldsuite-desktop] main starting, pid=', process.pid);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  console.log('[weldsuite-desktop] another instance already running, exiting');
  app.quit();
  process.exit(0);
}
console.log('[weldsuite-desktop] got single-instance lock');

app.on('second-instance', (_event, argv) => {
  focusMainWindow();
  const deepLink = argv.find((arg) => arg.startsWith(`${DEEP_LINK_SCHEME}://`));
  if (deepLink) routeDeepLink(deepLink);
});

if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME, process.execPath, [path.resolve(process.argv[1]!)]);
  }
} else if (!STORE_BUILD) {
  app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
}

app.on('open-url', (event, url) => {
  event.preventDefault();
  routeDeepLink(url);
});

function routeDeepLink(url: string) {
  const window = currentWindow();
  if (!window) return;
  window.focus();
  window.activeContents?.send('weldsuite:deep-link', url);
}

function focusMainWindow() {
  currentWindow()?.focus();
}

// ---------------------------------------------------------------------------
// Windows and tabs
// ---------------------------------------------------------------------------

const closedTabs = new ClosedTabs<ClosedTab>();
/** The platform's "new tab" page, once a signed-in page has named it. */
let newTabUrl: string | null = null;
/** Its page for the panel next to a website, likewise. */
let panelUrl: string | null = null;
/** Whether the first-run pins were offered (tab-session.ts). */
let defaultsPinned = false;
let saveTimer: NodeJS.Timeout | undefined;
/** What the last window held, so quitting by closing it, or reopening from the Dock, brings it back. */
let lastWindows: SavedWindow[] = [];

const browser = new Browser({
  windows: () => windows,
  allTabs,
  appTabOf,
  fromApp,
  appUrl,
  currentWindow,
  changed: () => saveTabsSoon(),
});

function saveTabsNow() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (windows.size > 0) lastWindows = [...windows].map((window) => window.save()).filter((saved) => saved.tabs.length > 0);
  try {
    writeSession(sessionFilePath(app.getPath('userData')), {
      server: appUrl(),
      defaultsPinned,
      windows: lastWindows,
      // Without a window the open groups' tabs are in lastWindows.
      groups: [...(windows.size > 0 ? browser.prune() : browser.groups.all)],
    });
  } catch (err) {
    console.error('[weldsuite-desktop] failed to save the tabs:', err);
  }
}

function saveTabsSoon() {
  if (isQuitting) return;
  saveTimer ??= setTimeout(saveTabsNow, 1_000);
}

/** The last window is closing for good: keep what it holds before its tabs go. */
function keepLastWindow(window: ShellWindow) {
  if (windows.size > 1) return;
  saveTabsNow();
  windows.delete(window);
}

const host: ShellHost = {
  text,
  appUrl,
  newTabUrl: () => newTabUrl,
  panelUrl: () => panelUrl,
  linksOpen: () => getSettings().linksOpen,
  groups: browser.groups,
  panelGroups: () => browser.panelGroups(),
  assignGroup: (tab, group) => browser.assign(tab, group),
  closeGroup: (id) => void browser.close(id),
  findTab: (id) => allTabs().find((tab) => tab.id === id) ?? null,
  preload: (name) => path.join(__dirname, `../preload/${name}.cjs`),
  shellPageUrl,
  isOfflinePage,
  decideNavigation: (url) => decideNavigation(url, trustedOrigins()),
  icon: () => shellIcon('window'),
  theme: currentTheme,
  closedTabs,
  run: runCommand,
  openWindow,
  windowAt: (point) =>
    [...windows].find((window) => {
      if (!window.browserWindow.isVisible()) return false;
      const { x, y, width } = window.browserWindow.getBounds();
      return point.x >= x && point.x < x + width && point.y >= y && point.y < y + TITLEBAR_HEIGHT;
    }) ?? null,
  // Only the last window on screen: closing one of several closes it.
  hidesOnClose: (window) =>
    getSettings().closeToTray &&
    process.platform !== 'linux' &&
    ![...windows].some((other) => other !== window && other.browserWindow.isVisible()),
  isQuitting: () => isQuitting,
  changed: saveTabsSoon,
  focused: (window) => {
    lastFocused = window;
  },
  closing: keepLastWindow,
  // Someone chose to stay on a page after all.
  keptOpen: (window) => {
    windows.add(window);
    saveTabsSoon();
  },
  closed: (window) => {
    windows.delete(window);
    if (lastFocused === window) lastFocused = null;
    if (windows.size > 0) saveTabsSoon();
  },
  // Its picker, and a sign-in it waited for, went with the document: nothing
  // is left to answer, or to redeem the code.
  documentGone: (tab) => {
    resetSourcePicker(tab);
    if (browserSignInTab === tab) cancelBrowserSignIn();
  },
};

function createWindow(opts: ConstructorParameters<typeof ShellWindow>[1]): ShellWindow {
  const window = new ShellWindow(host, opts);
  windows.add(window);
  lastFocused ??= window;
  return window;
}

/** Another window, a little down from the one it came from, or under the pointer. */
function openWindow(opts: { near?: ShellWindow; at?: Electron.Point } = {}): ShellWindow {
  const from = (opts.near ?? currentWindow())?.browserWindow.getNormalBounds();
  let bounds = from ? { ...from, x: from.x + 28, y: from.y + 28 } : null;
  if (bounds && opts.at) bounds = { ...bounds, x: opts.at.x - 120, y: opts.at.y - TITLEBAR_HEIGHT / 2 };
  const window = createWindow({ bounds, show: true });
  lastFocused = window;
  return window;
}

/** The windows and tabs as they were left, or one window with the app in it. */
function openSavedWindows(show: boolean) {
  const session = readSession(sessionFilePath(app.getPath('userData')), appUrl());
  defaultsPinned = session.defaultsPinned;
  browser.groups.replaceAll(session.groups);
  const screens = screen.getAllDisplays().map((display) => display.workArea);
  for (const saved of session.windows) {
    const window = createWindow({ bounds: visibleBounds(saved.bounds, screens), maximized: saved.maximized, show });
    for (const tab of saved.tabs) window.restore(tab);
    window.restoreSplit(saved.split);
    window.activate(window.tabs.all[saved.active]!.id);
  }
  if (windows.size === 0) createWindow({ show }).open({ url: `${appUrl()}/` });
}

/** Run a shortcut or a menu item in a window. */
function runCommand(command: ShellCommand, window: ShellWindow) {
  const { tabs } = window;
  switch (command) {
    case 'new-tab':
      window.openNewTab();
      return;
    case 'new-window':
      openWindow({ near: window }).openNewTab();
      return;
    case 'close-tab':
      // A pinned tab stays: Ctrl+W once too often shouldn't take Mail away.
      if (window.activeTab && !window.activeTab.pinned) void window.close(window.activeTab.id);
      return;
    case 'close-window':
      window.browserWindow.close();
      return;
    case 'reopen-tab':
      window.reopenClosed();
      return;
    case 'next-tab':
    case 'previous-tab': {
      const next = tabs.step(command === 'next-tab' ? 1 : -1);
      if (next) window.activate(next.id);
      return;
    }
    case 'last-tab':
      window.activate(tabs.all.at(-1)?.id ?? -1);
      return;
    case 'reload':
    case 'hard-reload':
      window.reload(window.activeTab, command === 'hard-reload');
      return;
    case 'full-screen':
      window.browserWindow.setFullScreen(!window.browserWindow.isFullScreen());
      return;
    case 'zoom-in':
      window.zoom(1);
      return;
    case 'zoom-out':
      window.zoom(-1);
      return;
    case 'zoom-reset':
      window.zoom(0);
      return;
    case 'back':
      window.goBack();
      return;
    case 'forward':
      window.goForward();
      return;
    case 'address':
      window.focusAddress();
      return;
    default:
      window.activate(tabs.all[Number(command.slice('tab-'.length)) - 1]?.id ?? -1);
  }
}

/** The page's own command, when the shell knows it. */
const PAGE_COMMANDS: ReadonlySet<ShellCommand> = new Set([
  'reload',
  'hard-reload',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'back',
  'forward',
]);

/**
 * Load another server: the choice "Change server…" made. Every tab was on the
 * old one, so the app starts over with a single tab; the sign-in and
 * screen-share requests waiting on the old pages end with them.
 */
function applyServer(next: ServerChoice) {
  const changed = next.url !== server.url;
  server = next;
  refreshMenus();
  const window = currentWindow();
  if (!changed) {
    // Same server, perhaps after the can't-reach page: open it again.
    if (isOfflinePage(window?.activeContents?.getURL() ?? '')) window?.reload();
    return;
  }
  cancelBrowserSignIn();
  newTabUrl = null;
  panelUrl = null;
  browser.groups.replaceAll([]);
  defaultsPinned = false;
  closedTabs.clear();
  for (const other of windows) {
    if (other !== window) other.browserWindow.destroy();
  }
  window?.reset(`${appUrl()}/`);
}

/**
 * "Change server…": a small window of the shell's own (renderer/server), so
 * it works when the server doesn't. Over the current window, which comes
 * forward first: a modal over a hidden window wouldn't show.
 */
function openServerWindow() {
  if (serverWindow) {
    serverWindow.focus();
    return;
  }
  if (!currentWindow()?.browserWindow.isVisible()) focusMainWindow();
  const parent = currentWindow()?.browserWindow;
  const win = new BrowserWindow({
    width: 480,
    height: 520,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    parent,
    modal: !!parent,
    show: false,
    title: 'WeldSuite',
    icon: shellIcon('window'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/server.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  serverWindow = win;
  win.setMenu(null);
  // The page is the shell's own and loads nothing else.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    if (serverWindow === win) serverWindow = null;
  });
  win.loadURL(shellPageUrl('server')).catch((err) => {
    console.error('[weldsuite-desktop] failed to load the server window:', err);
  });
}

function closeServerWindow() {
  serverWindow?.close();
}

function shellIcon(use: IconUse) {
  return nativeImage.createFromPath(path.join(RESOURCES, iconFile(use, process.platform)));
}

function trayMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: text('open'), click: () => focusMainWindow() },
    { label: text('reload'), click: () => currentWindow()?.reload() },
    { type: 'separator' },
    { label: text('server', { host: serverHost(appUrl()) }), enabled: false },
    { label: text('changeServer'), click: () => openServerWindow() },
    { type: 'separator' },
    // The Store updates its installs itself.
    ...(STORE_BUILD
      ? []
      : [
          { label: text('checkForUpdates'), click: checkForUpdates },
          { type: 'separator' as const },
        ]),
    { label: text('quit'), click: () => { isQuitting = true; app.quit(); } },
  ]);
}

function checkForUpdates() {
  autoUpdater.checkForUpdatesAndNotify().catch(() => undefined);
}

/** macOS's menu bar (menus.ts). It stays when every window is closed, so New Tab opens one. */
function applicationMenu(): Menu | null {
  if (process.platform !== 'darwin') return null;
  return Menu.buildFromTemplate(
    menuBar(
      app.name,
      serverHost(appUrl()),
      {
        changeServer: openServerWindow,
        checkForUpdates: STORE_BUILD ? null : checkForUpdates,
        run: (command) => {
          if (command === 'help') {
            void shell.openExternal(HELP_URL);
            return;
          }
          const window = currentWindow();
          if (!window) {
            if (command === 'new-tab' || command === 'new-window' || command === 'open-app') openSavedWindows(true);
            return;
          }
          if (!window.browserWindow.isVisible()) window.focus();
          if (command === 'home') window.goHome();
          else if (command === 'open-app') window.openNewTab();
          else if (command === 'print') window.activeContents?.print();
          else runCommand(command, window);
        },
      },
      text,
    ),
  );
}

/** The tray and the macOS menu name the server, so they follow a change. */
function refreshMenus() {
  tray?.setContextMenu(trayMenu());
  Menu.setApplicationMenu(applicationMenu());
}

function createTray() {
  tray = new Tray(shellIcon('tray'));
  tray.setToolTip('WeldSuite');
  tray.setContextMenu(trayMenu());
  tray.on('click', () => focusMainWindow());
}

function registerIpc() {
  ipcMain.handle('weldsuite:get-desktop-sources', async (event, opts: { types?: Array<'screen' | 'window'>; thumbnailSize?: { width: number; height: number } } = {}) => {
    if (!fromApp(event)) return [];
    const sources = await desktopCapturer.getSources({
      types: opts.types ?? ['screen', 'window'],
      thumbnailSize: opts.thumbnailSize ?? { width: 320, height: 180 },
      fetchWindowIcons: true,
    });
    return sources.map(serializeSource);
  });

  // Screen-share picker handshake. Both are `on` (fire-and-forget) rather than
  // `handle` because they flow renderer→main only. Each tab answers for its own
  // picker; any other webContents (the title bar, a stray popup) for none.
  ipcMain.on('weldsuite:source-picker-ready', (event, ready: unknown) => {
    const tab = appTabOf(event);
    if (tab) tab.picker.ready = ready === true;
  });

  ipcMain.on('weldsuite:source-picker-result', (event, payload: { requestId?: unknown; sourceId?: unknown }) => {
    const pending = appTabOf(event)?.picker.pending;
    const requestId = payload?.requestId;
    if (!pending || typeof requestId !== 'number') return;
    const resolve = pending.get(requestId);
    // Already resolved by the timeout, or a duplicate reply — ignore.
    if (!resolve) return;
    pending.delete(requestId);
    resolve(typeof payload.sourceId === 'string' ? payload.sourceId : null);
  });

  ipcMain.handle('weldsuite:set-badge-count', (event, count: number) => {
    if (!fromApp(event)) return false;
    if (typeof count !== 'number' || Number.isNaN(count)) return false;
    if (process.platform === 'darwin') {
      app.dock?.setBadge(count > 0 ? String(count) : '');
    } else {
      app.setBadgeCount(count);
    }
    return true;
  });

  ipcMain.handle('weldsuite:show-notification', (event, opts: {
    title: string;
    body?: string;
    silent?: boolean;
    actionUrl?: string;
  }) => {
    if (!fromApp(event) || !Notification.isSupported()) return false;
    if (!getSettings().notificationsEnabled) return false;
    const from = tabOf(event);
    // Its workspace is the one the page has open now, not at the click.
    const link = typeof opts.actionUrl === 'string' ? linkFromPage(opts.actionUrl, from?.url) : undefined;
    const n = new Notification({
      title: opts.title,
      body: opts.body ?? '',
      silent: opts.silent ?? false,
    });
    n.on('click', () => {
      openNotification(link, from);
    });
    n.show();
    return true;
  });

  ipcMain.handle('weldsuite:flash-frame', (event, flag: boolean) => {
    if (!fromApp(event)) return;
    (tabOf(event)?.window ?? currentWindow())?.browserWindow.flashFrame(flag);
  });

  ipcMain.handle('weldsuite:open-external', (event, url: string) => {
    if (!fromApp(event) || !/^https?:\/\//.test(url)) return false;
    shell.openExternal(url);
    return true;
  });

  ipcMain.handle('weldsuite:app-info', (event) => {
    if (!fromApp(event)) return null;
    return {
      platform: process.platform,
      version: app.getVersion(),
      appUrl: appUrl(),
      deepLinkScheme: DEEP_LINK_SCHEME,
      // The platform hides what a Store install can't do (launch at login).
      windowsStore: STORE_BUILD,
    };
  });

  // Sign-in (docs/auth-handoff.md):
  // the page builds the authorization request and redeems the code; this
  // side opens a one-shot loopback listener and the system browser, and
  // hands back the callback URL once its `state` matches. No token passes here.
  ipcMain.handle('weldsuite:oidc-sign-in:start', async (event) => {
    const tab = appTabOf(event);
    if (!tab) throw new Error('weldsuite:oidc-sign-in answers the WeldSuite app only');
    cancelBrowserSignIn();
    // The browser is only ever sent to this issuer, whatever the page asks.
    const issuer = await readIssuerOrigin();
    if (!issuer) throw new Error("weldsuite:oidc-sign-in needs an OIDC issuer in the app's /config.json");
    const flow = await LoopbackSignIn.open();
    browserSignIn = flow;
    browserSignInIssuer = issuer;
    browserSignInTab = tab;
    return { id: flow.id, redirectUri: flow.redirectUri };
  });

  ipcMain.handle(
    'weldsuite:oidc-sign-in:authorize',
    async (event, opts: { id?: unknown; url?: unknown; page?: unknown } = {}): Promise<LoopbackOutcome> => {
      const tab = appTabOf(event);
      if (!tab) return { status: 'failed', reason: 'invalid_request' };
      const flow = browserSignIn;
      const issuer = browserSignInIssuer;
      if (!flow || !issuer || opts?.id !== flow.id || flow.expecting) return { status: 'failed', reason: 'unknown_sign_in' };
      const url = typeof opts.url === 'string' ? opts.url : '';
      const checked = checkAuthorizationRequest(url, flow.redirectUri, issuer);
      if (!checked) {
        cancelBrowserSignIn();
        return { status: 'failed', reason: 'invalid_request' };
      }
      const outcome = flow.expect(checked.state, readPageText(opts.page));
      // The checked URL, rebuilt on the issuer's origin: never the page's
      // string. Its scheme and host are checked against the issuer once more,
      // right at the call, as an allowlist.
      const target = new URL(checked.url);
      const issuerUrl = new URL(issuer);
      const allowedSchemes = [issuerUrl.protocol];
      const allowedHosts = [issuerUrl.hostname];
      try {
        if (
          allowedSchemes.includes(target.protocol) &&
          allowedHosts.includes(target.hostname) &&
          target.port === issuerUrl.port
        ) {
          await shell.openExternal(target.href);
        } else {
          flow.fail('browser');
        }
      } catch {
        flow.fail('browser');
      }
      const result = await outcome;
      if (browserSignIn === flow) {
        browserSignIn = null;
        browserSignInTab = null;
      }
      if (result.status === 'callback') tab.window.focus();
      return result;
    },
  );

  ipcMain.handle('weldsuite:oidc-sign-in:cancel', (event, id: unknown) => {
    if (!appTabOf(event)) return false;
    if (browserSignIn && browserSignIn.id === id) cancelBrowserSignIn();
    return true;
  });

  ipcMain.handle('weldsuite:reload-app', (event) => {
    const tab = shownTabOf(event);
    const contents = tab?.view?.webContents;
    if (!tab || !contents) return false;
    // From the can't-reach page: back to the page the tab was on.
    if (isOfflinePage(contents.getURL())) tab.window.reload(tab);
    else contents.loadURL(`${appUrl()}/`).catch(() => undefined);
    return true;
  });

  // What a page left of the keyboard: reload, zoom, back and forward (preload).
  ipcMain.on('weldsuite:page-command', (event, command: unknown) => {
    const tab = shownTabOf(event);
    if (tab && tab.window.activeTab === tab && PAGE_COMMANDS.has(command as ShellCommand)) {
      runCommand(command as ShellCommand, tab.window);
    }
  });

  registerTabIpc();
  registerTitlebarIpc();
  registerMenuIpc();
  browser.registerIpc();

  // "Change server…" from the app (Settings → Desktop) or the can't-reach
  // page. It only opens the shell's own window, where the person chooses.
  ipcMain.handle('weldsuite:open-server-settings', (event) => {
    if (!shownTabOf(event)) return false;
    openServerWindow();
    return true;
  });

  // The "Change server…" window (renderer/server, preload/server.ts). Main
  // answers that window only, and checks the server itself before keeping it.
  const fromServerWindow = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) =>
    !!serverWindow && event.sender === serverWindow.webContents && isShellPageNamed(senderUrl(event), 'server');

  ipcMain.handle('weldsuite:server:get', (event) => {
    if (!fromServerWindow(event)) return null;
    const defaultUrl = resolveServer({ stored: null, development: process.env.NODE_ENV === 'development' }).url;
    return { current: appUrl(), defaultUrl, fromEnvironment: server.fromEnvironment };
  });

  ipcMain.handle('weldsuite:server:use', async (event, address: unknown) => {
    if (!fromServerWindow(event)) return { status: 'invalid' };
    if (server.fromEnvironment) return { status: 'locked' };
    const file = serverFilePath(app.getPath('userData'));
    if (address === null) {
      // Back to the default: WeldSuite EU.
      await writeStoredServer(file, null);
      applyServer(readServerChoice());
      closeServerWindow();
      return { status: 'ok' };
    }
    const result = await checkServer(address, netFetch);
    if (result.status !== 'ok') return result;
    await writeStoredServer(file, result.origin === DEFAULT_SERVER ? null : result.origin);
    applyServer(readServerChoice());
    closeServerWindow();
    return { status: 'ok' };
  });

  ipcMain.on('weldsuite:server:close', (event) => {
    if (fromServerWindow(event)) closeServerWindow();
  });

  ipcMain.handle('weldsuite:settings:get', async (event) => {
    return fromApp(event) ? loadSettings() : null;
  });

  ipcMain.handle('weldsuite:settings:set', async (event, partial: Partial<DesktopSettings>) => {
    if (!fromApp(event)) throw new Error('weldsuite:settings:set answers the WeldSuite app only');
    const next = await saveSettings(partial);
    const restartRequired = applySettings(next);
    return { settings: next, restartRequired };
  });

  ipcMain.handle('weldsuite:settings:defaults', (event) => {
    return fromApp(event) ? DEFAULT_SETTINGS : null;
  });

  ipcMain.handle('weldsuite:relaunch', (event) => {
    if (!fromApp(event)) return false;
    app.relaunch();
    isQuitting = true;
    app.quit();
    return true;
  });

  // A page reports its colours whenever its theme changes.
  ipcMain.on('weldsuite:page-theme', (event, payload: unknown) => {
    const tab = shownTabOf(event);
    const theme = readPageTheme(payload);
    // Tabs in the background catch up with the one someone is looking at.
    if (!theme || tab?.window.activeTab !== tab || !tab) return;
    if (sameTheme(currentTheme(), theme)) return;
    chromeTheme = theme;
    for (const window of windows) window.applyTheme(theme);
  });
}

/**
 * The tabs side of the bridge (`weldsuiteDesktop.tabs`): what a page tells
 * the shell about itself, and the tabs it opens. Only the app's own pages are
 * answered.
 */
function registerTabIpc() {
  ipcMain.on('weldsuite:tabs:update', (event, info: unknown) => {
    const tab = appTabOf(event);
    if (!tab || typeof info !== 'object' || info === null) return;
    const { app: appCode, icon, railWidth, unreadApps, newTabUrl: newTab, panelUrl: panel } = info as Record<string, unknown>;
    const app = readAppCode(appCode);
    // No icon yet (it's still being drawn): the one the tab has stays, unless it's another app's.
    if (icon !== undefined || app !== tab.app) tab.icon = readIcon(icon);
    tab.app = app;
    tab.page = { railWidth: typeof railWidth === 'number' && railWidth >= 0 && railWidth <= 400 ? railWidth : 0 };
    if (typeof newTab === 'string' && isAppPage(newTab, appUrl())) newTabUrl = newTab;
    if (typeof panel === 'string' && isAppPage(panel, appUrl())) panelUrl = panel;
    // One page knows what's unread everywhere, so it speaks for the tabs that aren't loaded too.
    if (Array.isArray(unreadApps)) {
      const unread = new Set(unreadApps.map(readAppCode));
      for (const other of allTabs()) other.badge = other.app !== null && unread.has(other.app);
    }
    for (const window of windows) window.refresh();
    saveTabsSoon();
  });

  ipcMain.handle('weldsuite:tabs:state', (event) => ({ pinned: appTabOf(event)?.pinned ?? false }));

  ipcMain.handle('weldsuite:tabs:open', (event, url: unknown, opts: unknown) => {
    const tab = appTabOf(event);
    if (!tab || typeof url !== 'string' || !isAppPage(url, appUrl())) return false;
    const background = (opts as { background?: unknown } | null)?.background === true;
    tab.window.open({ url, openerId: tab.id }, { beside: true, background });
    return true;
  });

  ipcMain.handle('weldsuite:tabs:recently-closed', (event) =>
    appTabOf(event) ? closedTabs.list().slice(0, 8).map(({ title, icon, url }) => ({ title, icon, url })) : [],
  );

  // From the "new tab" page, so the reopened tab takes its place.
  ipcMain.handle('weldsuite:tabs:reopen', (event, index: unknown) => {
    const tab = appTabOf(event);
    if (!tab || typeof index !== 'number' || !closedTabs.list()[index]) return false;
    tab.window.reopenClosed(index);
    void tab.window.close(tab.id);
    return true;
  });

  // The first time someone is signed in: Mail and Chat, pinned. Once per profile.
  ipcMain.handle('weldsuite:tabs:pin-defaults', (event, wanted: unknown) => {
    const tab = appTabOf(event);
    if (!tab || defaultsPinned || !Array.isArray(wanted)) return false;
    defaultsPinned = true;
    for (const value of wanted.slice(0, 4)) {
      const saved = readSavedTab(value, appUrl());
      if (saved && !allTabs().some((other) => other.pinned && other.app === saved.app)) {
        tab.window.restore({ ...saved, pinned: true });
      }
    }
    saveTabsSoon();
    return true;
  });
}

/** What the page that draws a window's menus (renderer/menu) answers. Main listens to that page only. */
function registerMenuIpc() {
  const menuOf = (event: IpcEvent) =>
    isShellPageNamed(senderUrl(event), 'menu') ? [...windows].find(({ menu }) => menu.owns(event.sender))?.menu : undefined;
  ipcMain.on('weldsuite:menu:choose', (event, id: unknown) => {
    if (typeof id === 'number') menuOf(event)?.choose(id);
  });
  ipcMain.on('weldsuite:menu:close', (event) => menuOf(event)?.hide());
}

/** What the title bar's page (renderer/titlebar) asks for. Main answers a window's own title bar only. */
function registerTitlebarIpc() {
  ipcMain.handle('weldsuite:titlebar:state', (event) => titlebarOf(event)?.state() ?? null);

  const on = (channel: string, act: (window: ShellWindow, ...args: number[]) => void) => {
    ipcMain.on(`weldsuite:titlebar:${channel}`, (event, ...args: unknown[]) => {
      const window = titlebarOf(event);
      if (window && args.every((arg): arg is number => typeof arg === 'number' && Number.isInteger(arg))) act(window, ...args);
    });
  };
  on('activate', (window, id = -1) => window.activate(id));
  on('close', (window, id = -1) => void window.close(id));
  on('new-tab', (window) => window.openNewTab());
  on('move', (window, id = -1, index = 0) => window.move(id, index));
  on('detach', (window, id = -1) => window.detach(id));
  on('tab-menu', (window, id = -1, x = 0, y = 0, keyboard = 0) => window.showTabMenu(id, { x, y }, keyboard === 1));
  on('tab-list', (window, x = 0, y = 0, keyboard = 0) => window.showTabList({ x, y }, keyboard === 1));
  on('back', (window) => window.goBack());
  on('forward', (window) => window.goForward());
  on('reload', (window) => window.reload());
  on('home', (window) => window.goHome());
  on('open-in-browser', (window) => window.openInBrowser());
  on('beside', (window) => window.toggleBeside());
  on('divider', (window, x = 0) => window.setDivider(x));
  on('panel', (window, section = -1) => {
    const wanted = PANEL_SECTIONS[section];
    if (wanted) window.togglePanel(wanted);
  });
  ipcMain.handle('weldsuite:titlebar:go-to', (event, address: unknown) => {
    const window = titlebarOf(event);
    return window !== null && typeof address === 'string' && window.goTo(address);
  });
}

/**
 * A notification was clicked: go to its link in the tab that is already in
 * that app, else in a new one, so it never takes over the page someone is
 * working in. Without a link, show the tab it came from.
 */
function openNotification(actionUrl: string | undefined, from: Tab | null) {
  const origin = from && allTabs().includes(from) ? from : null;
  const target = actionUrl ? tabForLink(actionUrl, allTabs(), appUrl()) : origin;
  if (target) {
    // Not loaded yet: the page can't hear about the link, so it opens there.
    const loaded = target.view !== null;
    if (!loaded && actionUrl) target.url = new URL(actionUrl, appUrl()).toString();
    target.window.activate(target.id);
    target.window.focus();
    if (loaded && actionUrl) target.view?.webContents.send('weldsuite:notification-click', { actionUrl: linkInPage(actionUrl) });
    return;
  }
  const window = currentWindow();
  if (!window) return;
  window.focus();
  if (!actionUrl?.startsWith('/') || actionUrl.startsWith('//')) return;
  window.open({ url: new URL(actionUrl, appUrl()).toString() });
}

/**
 * Screen-share capture, i.e. what happens when the page calls
 * `navigator.mediaDevices.getDisplayMedia()` (RealtimeKit does this itself
 * inside `enableScreenShare()`, so the call sites in WeldMeet/WeldChat never
 * see the request).
 *
 * `useSystemPicker: true` routes the request to the OS picker wherever one
 * exists — macOS 15+ and Wayland — and this handler is never invoked there.
 * Everywhere else (Windows, older macOS, X11) Electron calls the handler and
 * expects us to produce a source. There is no built-in UI for that, so the
 * choice is delegated to the app, which renders the picker over the meeting.
 *
 * Anything other than an explicit choice denies the request. `callback({})`
 * makes `getDisplayMedia` reject exactly as a cancelled browser picker does,
 * which the call contexts already handle (they check `screenShareEnabled`
 * after the SDK swallows the rejection).
 */
function registerDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!request.frame || !isAppPage(request.frame.url, appUrl())) {
      callback({});
      return;
    }

    let sources: Electron.DesktopCapturerSource[];
    try {
      sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: true,
      });
    } catch (err) {
      console.error('[weldsuite-desktop] desktopCapturer.getSources failed:', err);
      callback({});
      return;
    }

    if (sources.length === 0) {
      console.warn('[weldsuite-desktop] no capturable sources — denying screen share');
      callback({});
      return;
    }

    const chosenId = await requestSourceFromRenderer(request.frame, sources.map(serializeSource));
    if (!chosenId) {
      callback({});
      return;
    }

    // Match back to the live source object — `callback` needs the real
    // DesktopCapturerSource, not the serialized copy the app picked from.
    const chosen = sources.find((s) => s.id === chosenId);
    if (!chosen) {
      console.warn(`[weldsuite-desktop] picker chose unknown source id "${chosenId}"`);
      callback({});
      return;
    }

    callback({ video: chosen });
  }, { useSystemPicker: true });
}

/** Permissions (camera, microphone, notifications, clipboard, …) go to the app's own pages (origins.ts). */
function registerPermissionHandlers() {
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const externalUrl = 'externalURL' in details ? details.externalURL : undefined;
    callback(
      allowsPermission(
        { permission, requestingUrl: details.requestingUrl, pageUrl: contents?.getURL() ?? '', externalUrl },
        trustedOrigins(),
      ),
    );
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    allowsPermission(
      { permission, requestingUrl: details.requestingUrl ?? requestingOrigin, pageUrl: contents?.getURL() ?? '' },
      trustedOrigins(),
    ),
  );
}

function serializeSource(s: Electron.DesktopCapturerSource): SerializedDesktopSource {
  return {
    id: s.id,
    name: s.name,
    displayId: s.display_id,
    thumbnailDataUrl: s.thumbnail.toDataURL(),
    appIconDataUrl: s.appIcon?.toDataURL() ?? null,
  };
}

interface SerializedDesktopSource {
  id: string;
  name: string;
  displayId: string;
  thumbnailDataUrl: string;
  appIconDataUrl: string | null;
}

/**
 * Ask the tab that wants to share to show its source picker. Resolves to the
 * chosen source id, or null if the user cancelled, the request timed out, or
 * no picker is mounted.
 */
function requestSourceFromRenderer(frame: Electron.WebFrameMain | null, sources: SerializedDesktopSource[]): Promise<string | null> {
  const contents = frame ? webContents.fromFrame(frame) : undefined;
  const tab = allTabs().find((candidate) => candidate.view && candidate.view.webContents === contents);
  if (!contents || !tab?.picker.ready) {
    console.warn('[weldsuite-desktop] app has no screen-share picker mounted — denying screen share');
    return Promise.resolve(null);
  }

  const { pending } = tab.picker;
  const requestId = ++pickerRequestSeq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      console.warn(`[weldsuite-desktop] source pick #${requestId} timed out — denying screen share`);
      resolve(null);
    }, SOURCE_PICKER_TIMEOUT_MS);

    pending.set(requestId, (sourceId) => {
      clearTimeout(timer);
      resolve(sourceId);
    });

    contents.send('weldsuite:select-desktop-source', { requestId, sources });
  });
}

/**
 * Drop a tab's picker state. Called when its document is replaced or the tab
 * closes: the picker that would have answered no longer exists, so every
 * in-flight request has to fail closed instead of waiting out its timeout.
 */
function resetSourcePicker({ picker }: Tab) {
  picker.ready = false;
  const pending = [...picker.pending.values()];
  picker.pending.clear();
  for (const resolve of pending) resolve(null);
}

/**
 * Look for an update at launch and every few hours after (update-checks.ts).
 * A failed look never blocks or crashes the app. The looks stop for this run
 * once there's nothing more to gain from them:
 * - an update has been downloaded: it installs when the app quits, and looking
 *   again would only repeat the "ready to install" notification;
 * - this install refused an update's signature (ERR_UPDATER_INVALID_SIGNATURE:
 *   the Windows installer on the feed is unsigned, and installs check it
 *   against `publisherName`): every look would download the installer again
 *   only to throw it away.
 */
function startUpdateChecks(): void {
  const checks = scheduleUpdateChecks(() => autoUpdater.checkForUpdatesAndNotify());
  autoUpdater.on('update-downloaded', () => checks.stop());
  autoUpdater.on('error', (err: Error & { code?: unknown }) => {
    console.error('[weldsuite-desktop] update failed:', err.message);
    if (err.code === 'ERR_UPDATER_INVALID_SIGNATURE') checks.stop();
  });
}

void app.whenReady().then(async () => {
  server = readServerChoice();
  Menu.setApplicationMenu(applicationMenu());

  // Load full settings async (re-validates file) and apply login-item / OS-level
  // preferences. Hardware-accel was already handled pre-ready using the sync load.
  try {
    const settings = await loadSettings();
    applySettings(settings);
  } catch (err) {
    console.error('[weldsuite-desktop] applySettings failed:', err);
  }

  registerIpc();
  registerPermissionHandlers();
  registerDisplayMediaHandler();
  openSavedWindows(!getSettings().startMinimized);
  createTray();

  if (process.env.NODE_ENV !== 'development' && !STORE_BUILD) {
    startUpdateChecks();
  }

  app.on('activate', () => {
    if (windows.size === 0) openSavedWindows(true);
    else focusMainWindow();
  });
});

app.on('before-quit', () => {
  // The windows are still as they were; from here on they only close.
  if (!isQuitting || saveTimer) saveTabsNow();
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
