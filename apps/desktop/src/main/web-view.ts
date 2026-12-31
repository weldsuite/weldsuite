import { WebContentsView, type WebContents } from 'electron';
import { pageCommand } from '../shared/shortcuts';
import { drawIcon } from './page-text';
import type { ShellHost, Tab } from './shell-window';
import { parseWebUrl } from './web-pages';
import { styleScrollbars } from './web-scrollbar';
import { siteIcon, webSession } from './web-session';

/**
 * A tab with a website in it. Unlike a page of the server it's a stranger: its
 * own session, a sandboxed process, no preload and so no bridge. The shell
 * reads it from outside (page-text.ts, the login form) when a person asks.
 */

/** The shell's scripts run in a world of their own in the page, out of its reach. */
const SHELL_WORLD = 7001;
/** How long after a click or a key a page may still open something. */
const INPUT_COUNTS_MS = 10_000;
const PRESSES = new Set(['mouseDown', 'keyDown', 'rawKeyDown', 'gestureTap', 'touchStart']);

const isMac = process.platform === 'darwin';

export class WebState {
  /** Why the page isn't there: Chromium's own words, or `crashed`. */
  failure: string | null = null;
  /** Something the shell did instead of the page, shown until the next one. */
  note: string | null = null;
  /** How many pages it has shown; 0 before the first. */
  version = 0;
  private lastInput = 0;

  /** `returnTo`: the app tab that sent the person here, for a sign-in or a connection. */
  constructor(readonly returnTo: number | null) {}

  used(): void {
    this.lastInput = Date.now();
  }

  usedRecently(): boolean {
    return Date.now() - this.lastInput < INPUT_COUNTS_MS;
  }
}

/** Run a self-contained function in a page, in the shell's own world. */
export function runInPage<Args extends unknown[], Result>(
  contents: WebContents,
  run: (...args: Args) => Result,
  ...args: Args
): Promise<Awaited<Result>> {
  const code = `(${run.toString()})(${args.map((arg) => JSON.stringify(arg)).join(', ')})`;
  return contents.executeJavaScriptInIsolatedWorld(SHELL_WORLD, [{ code }]) as Promise<Awaited<Result>>;
}

export function createWebView(tab: Tab, host: ShellHost): WebContentsView {
  const session = webSession((contents) => {
    const owner = contents && [...tab.window.tabs.all].find((other) => other.view?.webContents === contents);
    return owner?.web.usedRecently() ?? false;
  });
  const view = new WebContentsView({
    webPreferences: {
      session,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
      // Chromium's PDF viewer.
      plugins: true,
    },
  });
  // A site without a background of its own expects paper.
  view.setBackgroundColor('#ffffff');
  const contents = view.webContents;
  const { web } = tab;

  contents.setWindowOpenHandler((details) => {
    tab.window.webWindowOpen(tab, details);
    return { action: 'deny' };
  });
  const guard = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
    if (event.isMainFrame && tab.window.webNavigation(tab, event.url)) event.preventDefault();
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);
  contents.on('will-prevent-unload', (event) => tab.window.confirmLeave(event));

  const moved = (url: string) => {
    if (!parseWebUrl(url)) return;
    if (new URL(url).host !== parseWebUrl(tab.url)?.host) tab.icon = null;
    tab.url = url;
    web.version += 1;
    web.note = null;
    tab.window.layout();
    tab.window.tabsChanged();
  };
  contents.on('did-navigate', (_event, url) => {
    tab.htmlFullScreen = false;
    tab.title = parseWebUrl(url)?.host ?? tab.title;
    web.failure = null;
    moved(url);
    void styleScrollbars(contents, tab.window.titlebar);
  });
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) moved(url);
  });
  contents.on('did-start-loading', () => tab.window.refresh());
  contents.on('did-stop-loading', () => tab.window.refresh());
  contents.on('page-title-updated', (_event, title, explicitSet) => {
    if (!explicitSet || !title.trim()) return;
    tab.title = title.trim().slice(0, 200);
    tab.window.tabsChanged();
  });

  const fail = (reason: string) => {
    web.failure = reason;
    tab.window.layout();
    tab.window.refresh();
  };
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    // -3 (ERR_ABORTED): another navigation replaced this one, or it was a download.
    if (!isMainFrame || code === -3) return;
    if (parseWebUrl(url)) tab.url = url;
    fail(`${description} (${code})`);
  });
  contents.on('render-process-gone', (_event, { reason }) => {
    if (reason !== 'clean-exit') fail('crashed');
  });

  contents.on('page-favicon-updated', (_event, icons) => {
    const { version } = web;
    void siteIcon(session, icons, (base64, type) => runInPage(contents, drawIcon, base64, type)).then((icon) => {
      if (!icon || web.version !== version || contents.isDestroyed()) return;
      tab.icon = icon;
      tab.window.tabsChanged();
    });
  });

  contents.on('enter-html-full-screen', () => {
    tab.htmlFullScreen = true;
    tab.window.layout();
  });
  contents.on('leave-html-full-screen', () => {
    tab.htmlFullScreen = false;
    tab.window.layout();
  });
  contents.once('destroyed', () => setImmediate(() => tab.window.viewGone(tab, view)));
  contents.on('context-menu', (_event, params) => tab.window.showPageMenu(contents, params, tab));
  contents.on('input-event', (_event, input) => {
    if (PRESSES.has(input.type)) web.used();
  });

  // Without a preload the page can't pass its keys on, so the shell takes
  // reload, zoom, back and forward, and Ctrl+L, before the page sees them.
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const press = { key: input.key, ctrl: input.control, shift: input.shift, alt: input.alt, meta: input.meta };
    const address = input.key.toLowerCase() === 'l' && (isMac ? input.meta : input.control) && !input.shift && !input.alt;
    const command = address ? 'address' : pageCommand(press, isMac);
    if (!command) return;
    event.preventDefault();
    host.run(command, tab.window);
  });
  tab.window.watchKeys(contents, () => tab.window);
  return view;
}
