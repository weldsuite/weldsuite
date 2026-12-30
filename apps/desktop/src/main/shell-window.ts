import { BrowserWindow, Menu, WebContentsView, clipboard, dialog, nativeImage, screen, shell, type WebContents } from 'electron';
import type { TitlebarState, TitlebarTheme } from '../shared/shell-state';
import { reservedCommand, type ShellCommand } from '../shared/shortcuts';
import { classifyWindowOpen, isAppPage, isExternalUrl } from './links';
import { pageMenu, tabListMenu, tabMenu } from './menus';
import type { Navigation } from './origins';
import type { ShellString } from './strings';
import type { Bounds, SavedTab, SavedWindow } from './tab-session';
import { TabList, tabLabel, type ClosedTabs } from './tabs';

/** Height of the title bar with the tabs. Also in renderer/titlebar/titlebar.css. */
export const TITLEBAR_HEIGHT = 40;

/** How long a page gets to answer that it may close before it's closed anyway. */
const UNLOAD_TIMEOUT_MS = 3_000;

/** How long a loaded page gets to report through the tabs bridge before the title bar shows back, forward and reload itself. */
const REPORT_TIMEOUT_MS = 2_500;

const isMac = process.platform === 'darwin';

/** A page that has reported through the tabs bridge (`weldsuite:tabs:update`). */
export interface PageChrome {
  /** Width of the page's rail in CSS pixels; 0 without one. */
  railWidth: number;
}

export interface ScreenPicker {
  /** The page has its screen-share picker mounted. */
  ready: boolean;
  pending: Map<number, (sourceId: string | null) => void>;
}

/**
 * One tab: a page of the server in a web view of its own. The view is made
 * the first time the tab is shown, so a restored window loads one page, not
 * all of them.
 */
export interface Tab extends SavedTab {
  readonly id: number;
  window: ShellWindow;
  view: WebContentsView | null;
  badge: boolean;
  /** Null until the current document has reported. */
  page: PageChrome | null;
  /** The document is there and had its chance to report. */
  settled: boolean;
  /** In-page full screen (a video): the view covers the title bar. */
  htmlFullScreen: boolean;
  picker: ScreenPicker;
}

export interface NewTab extends Partial<SavedTab> {
  url: string;
}

/** What a window needs from the app around it (index.ts). */
export interface ShellHost {
  text(key: ShellString, values?: Record<string, string>): string;
  appUrl(): string;
  /** The platform's "new tab" page; null while no page has named it (signed out, or an older server). */
  newTabUrl(): string | null;
  preload(name: 'index' | 'titlebar'): string;
  shellPageUrl(page: 'titlebar' | 'offline', query?: Record<string, string>): string;
  isOfflinePage(url: string): boolean;
  /** Where a top-level navigation or redirect of a page goes (origins.ts). */
  decideNavigation(url: string): Navigation;
  icon(): Electron.NativeImage;
  theme(): TitlebarTheme;
  closedTabs: ClosedTabs<ClosedTab>;
  /** Run a shortcut or a menu item in a window. */
  run(command: ShellCommand, window: ShellWindow): void;
  openWindow(opts?: { near?: ShellWindow; at?: Electron.Point }): ShellWindow;
  windowAt(point: Electron.Point): ShellWindow | null;
  /** Hide to the tray instead of closing. */
  hidesOnClose(window: ShellWindow): boolean;
  isQuitting(): boolean;
  /** The windows or tabs changed: save them. */
  changed(): void;
  focused(window: ShellWindow): void;
  closing(window: ShellWindow): void;
  /** It isn't closing after all. */
  keptOpen(window: ShellWindow): void;
  closed(window: ShellWindow): void;
  /** A tab's document was replaced, or the tab is gone. */
  documentGone(tab: Tab): void;
}

export interface ClosedTab extends SavedTab {
  index: number;
}

let nextTabId = 1;

/**
 * One window: the title bar (its own web contents, renderer/titlebar) and
 * under it the web view of the active tab.
 */
export class ShellWindow {
  readonly browserWindow: BrowserWindow;
  readonly tabs = new TabList<Tab>();
  private stateQueued = false;
  private closeConfirmed = false;

  constructor(
    private readonly host: ShellHost,
    opts: { bounds?: Bounds | null; maximized?: boolean; show: boolean },
  ) {
    const theme = host.theme();
    this.browserWindow = new BrowserWindow({
      width: 1440,
      height: 900,
      ...(opts.bounds ?? {}),
      minWidth: 960,
      minHeight: 600,
      show: false,
      title: 'WeldSuite',
      backgroundColor: theme.chrome,
      icon: host.icon(),
      // The window's own web contents is the title bar; the tabs' web views
      // sit under it, shifted down by TITLEBAR_HEIGHT.
      titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
      ...(isMac ? { trafficLightPosition: { x: 14, y: 13 } } : { titleBarOverlay: this.overlay(theme) }),
      webPreferences: {
        preload: host.preload('titlebar'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    const win = this.browserWindow;
    if (!isMac) win.setMenuBarVisibility(false);
    win.once('ready-to-show', () => {
      this.layout();
      if (opts.maximized) win.maximize();
      if (opts.show) win.show();
      else if (opts.maximized) win.hide();
    });
    this.watchWindow();
    this.watchTitlebar();
  }

  get titlebar(): WebContents {
    return this.browserWindow.webContents;
  }

  get activeTab(): Tab | null {
    return this.tabs.activeTab;
  }

  get activeContents(): WebContents | null {
    return this.activeTab?.view?.webContents ?? null;
  }

  private get destroyed(): boolean {
    return this.browserWindow.isDestroyed();
  }

  // ---------------------------------------------------------------- window

  private overlay(theme: TitlebarTheme): Electron.TitleBarOverlay {
    return { color: theme.chrome, symbolColor: theme.dark ? '#ffffff' : '#0a0a0a', height: TITLEBAR_HEIGHT - 1 };
  }

  private watchWindow(): void {
    const win = this.browserWindow;
    const relayout = () => {
      this.layout();
      this.host.changed();
    };
    win.on('resize', relayout);
    win.on('move', () => this.host.changed());
    win.on('maximize', relayout);
    win.on('unmaximize', relayout);
    win.on('enter-full-screen', () => {
      relayout();
      this.refresh();
    });
    win.on('leave-full-screen', () => {
      relayout();
      this.refresh();
    });
    win.on('focus', () => {
      this.host.focused(this);
      this.activeContents?.focus();
      this.refresh();
    });
    win.on('blur', () => this.refresh());
    // A mouse's own back and forward buttons (Windows).
    win.on('app-command', (event, command) => {
      if (command === 'browser-backward') this.goBack();
      else if (command === 'browser-forward') this.goForward();
      else return;
      event.preventDefault();
    });
    win.on('swipe', (_event, direction) => {
      if (direction === 'left') this.goBack();
      else if (direction === 'right') this.goForward();
    });

    win.on('close', (event) => {
      if (this.host.isQuitting() || this.closeConfirmed) return;
      event.preventDefault();
      if (this.host.hidesOnClose(this)) win.hide();
      else void this.closeWithTabs();
    });
    win.on('closed', () => {
      for (const tab of this.tabs.all) {
        this.host.documentGone(tab);
        // A web view outlives its window unless it's closed.
        if (tab.view) contentsOf(tab.view)?.close();
        tab.view = null;
      }
      this.host.closed(this);
    });
  }

  /** Close every tab, then the window; a page that would lose changes can stop it. */
  private async closeWithTabs(): Promise<void> {
    this.host.closing(this);
    for (const tab of [...this.tabs.all]) {
      if (tab.view && !(await this.unload(tab))) {
        this.host.keptOpen(this);
        this.activate(tab.id);
        return;
      }
    }
    for (const tab of [...this.tabs.all].reverse()) this.remember(tab);
    this.closeConfirmed = true;
    if (!this.destroyed) this.browserWindow.close();
  }

  private watchTitlebar(): void {
    const contents = this.titlebar;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('did-finish-load', () => this.refresh());
    this.watchKeys(contents, () => this);
    if (process.env.NODE_ENV === 'development') {
      contents.on('did-fail-load', (_event, code, description, url) => {
        console.error(`[titlebar] did-fail-load ${url}: ${description} (${code})`);
      });
      contents.on('console-message', ({ level, message }) => {
        if (level === 'warning' || level === 'error') console.warn(`[titlebar] ${level}: ${message}`);
      });
    }
    contents.loadURL(this.host.shellPageUrl('titlebar')).catch((err) => {
      console.error('[weldsuite-desktop] failed to load the title bar:', err);
    });
  }

  /** The shell's own keys, taken before the page (or the title bar) sees them. */
  private watchKeys(contents: WebContents, window: () => ShellWindow): void {
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const command = reservedCommand(
        { key: input.key, ctrl: input.control, shift: input.shift, alt: input.alt, meta: input.meta },
        isMac,
      );
      if (!command) return;
      event.preventDefault();
      this.host.run(command, window());
    });
  }

  focus(): void {
    const win = this.browserWindow;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  }

  applyTheme(theme: TitlebarTheme): void {
    if (this.destroyed) return;
    this.browserWindow.setBackgroundColor(theme.chrome);
    for (const tab of this.tabs.all) tab.view?.setBackgroundColor(theme.background);
    if (!isMac) this.browserWindow.setTitleBarOverlay(this.overlay(theme));
    this.refresh();
  }

  private layout(): void {
    const view = this.activeTab?.view;
    if (this.destroyed || !view) return;
    const { width, height } = this.browserWindow.getContentBounds();
    // Bounds can be empty before the window is shown, and a view laid out in
    // nothing keeps that size.
    if (width <= 0 || height <= 0) return;
    const top = this.activeTab?.htmlFullScreen ? 0 : TITLEBAR_HEIGHT;
    view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  }

  /** Send the title bar its state, once however many things changed. */
  refresh(): void {
    if (this.stateQueued) return;
    this.stateQueued = true;
    setImmediate(() => {
      this.stateQueued = false;
      if (!this.destroyed) this.titlebar.send('weldsuite:titlebar-state', this.state());
    });
  }

  state(): TitlebarState {
    const { text } = this.host;
    const active = this.activeTab;
    const zoom = active?.view?.webContents.getZoomFactor() ?? 1;
    return {
      tabs: this.tabs.all.map(({ id, title, icon, badge, pinned }) => ({ id, title, icon, badge, pinned })),
      activeId: this.tabs.activeId,
      theme: this.host.theme(),
      railWidth: Math.round((active?.page?.railWidth ?? 0) * zoom),
      nav: active && !active.page && active.settled ? this.navState() : null,
      focused: this.browserWindow.isFocused(),
      fullScreen: this.browserWindow.isFullScreen(),
      strings: {
        tabs: text('tabs'),
        newTab: text('newTab'),
        closeTab: text('closeTab'),
        allTabs: text('allTabs'),
        back: text('back'),
        forward: text('forward'),
        reload: text('reload'),
        home: text('home'),
        unread: text('unread'),
      },
    };
  }

  private tabsChanged(): void {
    this.refresh();
    this.host.changed();
  }

  save(): SavedWindow {
    return {
      bounds: this.browserWindow.getNormalBounds(),
      maximized: this.browserWindow.isMaximized(),
      active: Math.max(0, this.tabs.indexOf(this.tabs.activeId ?? -1)),
      tabs: this.tabs.all.map(savedTab),
    };
  }

  // ------------------------------------------------------------------ tabs

  /** Open a tab, in front unless `background`. After the active one when `beside`, else at the end. */
  open(tab: NewTab, opts: { background?: boolean; beside?: boolean; index?: number } = {}): Tab {
    const created: Tab = {
      title: 'WeldSuite',
      icon: null,
      app: null,
      pinned: false,
      ...tab,
      id: nextTabId++,
      window: this,
      view: null,
      badge: false,
      page: null,
      settled: false,
      htmlFullScreen: false,
      picker: { ready: false, pending: new Map() },
    };
    const beside = opts.beside ? this.tabs.indexOf(this.tabs.activeId ?? -1) + 1 : undefined;
    this.tabs.add(created, { index: opts.index ?? beside });
    if (opts.background) {
      // Opened with a middle click: loads now, like a browser's.
      this.showView(created, false);
      this.tabsChanged();
    } else {
      this.activate(created.id);
    }
    return created;
  }

  /** Put a saved tab in the strip without loading it. */
  restore(tab: SavedTab): void {
    const created = { ...tab, id: nextTabId++, window: this, view: null, badge: false, page: null, settled: false, htmlFullScreen: false };
    this.tabs.add({ ...created, picker: { ready: false, pending: new Map() } });
    this.tabsChanged();
  }

  openNewTab(): Tab {
    return this.open({ url: this.newTabUrl(), title: this.host.text('newTab') });
  }

  private newTabUrl(): string {
    return this.host.newTabUrl() ?? `${this.host.appUrl()}/`;
  }

  activate(id: number): void {
    if (!this.tabs.activate(id)) return;
    const tab = this.activeTab!;
    this.showView(tab, true);
    for (const other of this.tabs.all) {
      if (other !== tab) other.view?.setVisible(false);
    }
    if (this.browserWindow.isFocused()) tab.view?.webContents.focus();
    this.tabsChanged();
  }

  private showView(tab: Tab, visible: boolean): void {
    if (!tab.view) {
      tab.view = this.createView(tab);
      this.browserWindow.contentView.addChildView(tab.view);
      tab.view.webContents.loadURL(tab.url).catch(() => undefined);
    }
    tab.view.setVisible(visible);
    if (visible) this.layout();
  }

  /** Close a tab. False when its page has changes and the person stays. */
  async close(id: number): Promise<boolean> {
    const tab = this.tabs.get(id);
    if (!tab) return true;
    const last = this.tabs.size === 1;
    if (last && (tab.url === this.newTabUrl() || !this.host.newTabUrl())) {
      this.browserWindow.close();
      return true;
    }
    if (!(await this.unload(tab))) {
      this.activate(id);
      return false;
    }
    // Only now: the page may have taken a moment, and the tab moved meanwhile.
    if (tab.window !== this || !this.tabs.get(id)) return true;
    this.remember(tab);
    this.tabs.remove(id);
    if (this.tabs.size === 0) this.openNewTab();
    else this.activate(this.tabs.activeId!);
    return true;
  }

  async closeOthers(id: number): Promise<void> {
    for (const tab of [...this.tabs.all]) {
      if (tab.id !== id && !tab.pinned && !(await this.close(tab.id))) return;
    }
  }

  /** Every tab for one new one: the server changed. */
  reset(url: string): void {
    for (const tab of [...this.tabs.all]) {
      this.host.documentGone(tab);
      this.dropView(tab);
      this.tabs.remove(tab.id);
    }
    this.open({ url });
  }

  private remember(tab: Tab): void {
    if (tab.url === this.newTabUrl() || !isAppPage(tab.url, this.host.appUrl())) return;
    if (new URL(tab.url).pathname.startsWith('/auth/')) return;
    this.host.closedTabs.push({ ...savedTab(tab), index: this.tabs.indexOf(tab.id) });
  }

  reopenClosed(index = 0): void {
    const tab = this.host.closedTabs.take(index);
    if (tab) this.open(tab, { index: tab.index });
  }

  duplicate(id: number): void {
    const tab = this.tabs.get(id);
    if (tab) this.open({ ...savedTab(tab), pinned: false }, { index: this.tabs.indexOf(id) + 1 });
  }

  setPinned(id: number, pinned: boolean): void {
    if (!this.tabs.setPinned(id, pinned)) return;
    this.tellPinned(this.tabs.get(id)!);
    this.tabsChanged();
  }

  tellPinned(tab: Tab): void {
    tab.view?.webContents.send('weldsuite:tabs:state', { pinned: tab.pinned });
  }

  move(id: number, index: number): void {
    if (this.tabs.move(id, index)) this.host.changed();
    this.refresh();
  }

  /** The live view goes along, so the page keeps its state. */
  moveToWindow(id: number, target: ShellWindow, index?: number): void {
    const tab = this.tabs.get(id);
    if (!tab || target === this) return;
    this.tabs.remove(id);
    if (tab.view) this.browserWindow.contentView.removeChildView(tab.view);
    tab.window = target;
    target.tabs.add(tab, { index });
    if (tab.view) target.browserWindow.contentView.addChildView(tab.view);
    target.activate(tab.id);
    if (this.tabs.size > 0) {
      this.activate(this.tabs.activeId!);
    } else {
      this.closeConfirmed = true;
      this.browserWindow.close();
    }
  }

  /** Dropped away from the strip: into the window under the pointer, or one of its own. */
  detach(id: number): void {
    if (!this.tabs.get(id)) return;
    const point = screen.getCursorScreenPoint();
    const under = this.host.windowAt(point);
    if (under && under !== this) {
      this.moveToWindow(id, under);
      under.focus();
    } else if (this.tabs.size > 1) {
      this.moveToWindow(id, this.host.openWindow({ near: this, at: point }));
    }
  }

  private dropView(tab: Tab): void {
    const view = tab.view;
    if (!view) return;
    tab.view = null;
    if (!this.destroyed) this.browserWindow.contentView.removeChildView(view);
    contentsOf(view)?.close();
  }

  /** A page closed itself (`window.close()`): its tab goes too. */
  private viewGone(tab: Tab, view: WebContentsView): void {
    if (tab.view !== view || this.destroyed) return;
    this.host.documentGone(tab);
    this.dropView(tab);
    void this.close(tab.id);
  }

  /** Close a tab's page, asking first when it has unsaved changes. False when the person stays. */
  private unload(tab: Tab): Promise<boolean> {
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const settle = (closed: boolean) => {
        clearTimeout(timer);
        contents.off('destroyed', gone);
        contents.off('will-prevent-unload', asked);
        if (closed) {
          this.host.documentGone(tab);
          this.dropView(tab);
        }
        resolve(closed);
      };
      const gone = () => settle(true);
      // confirmLeave (below) has asked by the time this runs.
      const asked = (event: Electron.Event) => {
        if (!event.defaultPrevented) settle(false);
      };
      // A page that hangs can't answer; it's closed all the same.
      const timer = setTimeout(() => settle(true), UNLOAD_TIMEOUT_MS);
      contents.once('destroyed', gone);
      contents.on('will-prevent-unload', asked);
      contents.close({ waitForBeforeUnload: true });
    });
  }

  // ------------------------------------------------------------------ page

  private createView(tab: Tab): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: this.host.preload('index'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        webSecurity: true,
        spellcheck: true,
      },
    });
    view.setBackgroundColor(this.host.theme().background);
    const contents = view.webContents;
    // The tab may move to another window, so its handlers go through `tab.window`.
    contents.setWindowOpenHandler((details) => tab.window.handleWindowOpen(details));
    contents.on('did-create-window', (child) => {
      // A window the page opened for itself: a link in it goes to the browser.
      this.keepToOwnPages(child.webContents);
      child.webContents.setWindowOpenHandler(({ url }) => {
        if (isExternalUrl(url)) void shell.openExternal(url);
        return { action: 'deny' };
      });
    });

    this.keepToOwnPages(contents);
    contents.on('will-prevent-unload', (event) => tab.window.confirmLeave(event));

    let reportTimer: NodeJS.Timeout | undefined;
    // The document was replaced: its picker, its sign-in and what it reported went with it.
    contents.on('did-navigate', (_event, url) => {
      clearTimeout(reportTimer);
      this.host.documentGone(tab);
      tab.page = null;
      tab.settled = this.host.isOfflinePage(url);
      tab.htmlFullScreen = false;
      this.pageMoved(tab, url);
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) this.pageMoved(tab, url);
    });
    contents.on('did-finish-load', () => {
      clearTimeout(reportTimer);
      reportTimer = setTimeout(() => {
        tab.settled = true;
        if (contents.isDestroyed()) return;
        // It won't report (the sign-in page, say), so its own title is all there is.
        if (!tab.page && !this.host.isOfflinePage(contents.getURL())) tab.title = tabLabel(contents.getTitle());
        tab.window.tabsChanged();
      }, REPORT_TIMEOUT_MS);
    });
    contents.once('destroyed', () => {
      clearTimeout(reportTimer);
      // After whoever closed it has tidied up.
      setImmediate(() => tab.window.viewGone(tab, view));
    });
    contents.on('page-title-updated', (_event, title, explicitSet) => {
      if (!explicitSet || this.host.isOfflinePage(contents.getURL())) return;
      const label = tabLabel(title);
      // A page starts out as plain "WeldSuite"; until it says more, a pinned
      // or restored tab keeps the name it has.
      if (!tab.page && label === tabLabel('')) return;
      tab.title = label;
      tab.window.tabsChanged();
    });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      // -3 (ERR_ABORTED): another navigation replaced this one.
      if (code === -3) return;
      console.warn(`[weldsuite-desktop] failed to load ${url}: ${description} (${code})`);
      // The server didn't answer (offline, DNS, refused, a certificate error):
      // say so, with a way to try again or pick another server, instead of an
      // empty window. Only for the server's own pages: a link elsewhere that
      // fails (mailto:, another site) leaves the tab as it is.
      if (!isMainFrame || !isAppPage(url, this.host.appUrl())) return;
      const host = new URL(this.host.appUrl()).host;
      contents.loadURL(this.host.shellPageUrl('offline', { host, error: description })).catch(() => undefined);
    });
    contents.on('enter-html-full-screen', () => {
      tab.htmlFullScreen = true;
      tab.window.layout();
    });
    contents.on('leave-html-full-screen', () => {
      tab.htmlFullScreen = false;
      tab.window.layout();
    });
    contents.on('context-menu', (_event, params) => tab.window.showPageMenu(contents, params));
    this.watchKeys(contents, () => tab.window);
    return view;
  }

  /**
   * Sends identity providers, plain http elsewhere and mail links out of the
   * tab to the system browser (origins.ts). Frames inside a page go where they
   * like.
   */
  private keepToOwnPages(contents: WebContents): void {
    const guard = (event: Electron.Event, url: string) => {
      const decision = this.host.decideNavigation(url);
      if (decision === 'stay') return;
      event.preventDefault();
      if (decision === 'external') void shell.openExternal(url);
    };
    contents.on('will-navigate', (event) => guard(event, event.url));
    contents.on('will-redirect', (event) => {
      if (event.isMainFrame) guard(event, event.url);
    });
  }

  private pageMoved(tab: Tab, url: string): void {
    // The can't-reach page and a sign-in elsewhere aren't where the tab is.
    if (isAppPage(url, this.host.appUrl())) tab.url = url;
    // Signed out: the next person doesn't get to see what this one had open.
    if (isAppPage(url, this.host.appUrl()) && new URL(url).pathname === '/auth/login') this.host.closedTabs.clear();
    tab.window.tabsChanged();
  }

  private handleWindowOpen(details: Electron.HandlerDetails): Electron.WindowOpenHandlerResponse {
    const target = classifyWindowOpen(details, this.host.appUrl());
    if (target.kind === 'external') {
      void shell.openExternal(target.url);
    } else if (target.kind === 'tab') {
      this.open({ url: target.url }, { beside: true, background: target.background });
    } else if (target.kind === 'window') {
      // The page keeps a handle on a window it sized itself (WeldSlides' presenter view).
      if (target.popup) return { action: 'allow', overrideBrowserWindowOptions: { icon: this.host.icon(), autoHideMenuBar: true } };
      this.host.openWindow({ near: this }).open({ url: target.url });
    }
    return { action: 'deny' };
  }

  /** The page has unsaved changes and is about to go: leave or stay. */
  private confirmLeave(event: Electron.Event): void {
    const { text } = this.host;
    const choice = dialog.showMessageBoxSync(this.browserWindow, {
      type: 'question',
      title: 'WeldSuite',
      message: text('leaveTitle'),
      detail: text('leaveDetail'),
      buttons: [text('leave'), text('stay')],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    // Here preventDefault means: go ahead and unload.
    if (choice === 0) event.preventDefault();
  }

  private showPageMenu(contents: WebContents, params: Electron.ContextMenuParams): void {
    const template = pageMenu(
      params,
      { opensInApp: isAppPage(params.linkURL, this.host.appUrl()) },
      {
        openLinkInTab: (url) => this.open({ url }, { beside: true, background: true }),
        copyText: (value) => clipboard.writeText(value),
        replaceMisspelling: (word) => contents.replaceMisspelling(word),
        addToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
      },
      this.host.text,
    );
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window: this.browserWindow });
  }

  // ----------------------------------------------------------------- menus

  showTabMenu(id: number): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const template = tabMenu(
      {
        pinned: tab.pinned,
        only: this.tabs.size === 1,
        hasOthersToClose: this.tabs.all.some((other) => other !== tab && !other.pinned),
        canReopen: this.host.closedTabs.list().length > 0,
      },
      {
        newTab: () => this.openNewTab(),
        duplicate: () => this.duplicate(id),
        togglePinned: () => this.setPinned(id, !tab.pinned),
        moveToNewWindow: () => this.moveToWindow(id, this.host.openWindow({ near: this })),
        reload: () => this.reload(tab),
        copyLink: () => clipboard.writeText(tab.url),
        close: () => void this.close(id),
        closeOthers: () => void this.closeOthers(id),
        reopen: () => this.reopenClosed(),
      },
      this.host.text,
    );
    Menu.buildFromTemplate(template).popup({ window: this.browserWindow });
  }

  showTabList(at: Electron.Point): void {
    const tabs = this.tabs.all.map((tab) => ({
      id: tab.id,
      title: tab.title,
      active: tab.id === this.tabs.activeId,
      icon: tab.icon ? nativeImage.createFromDataURL(tab.icon).resize({ width: 16, height: 16 }) : undefined,
    }));
    Menu.buildFromTemplate(tabListMenu(tabs, (id) => this.activate(id))).popup({ window: this.browserWindow, ...at });
  }

  // ------------------------------------------------------------ navigation

  navState(): { canGoBack: boolean; canGoForward: boolean } {
    const history = this.activeContents?.navigationHistory;
    return { canGoBack: history?.canGoBack() ?? false, canGoForward: history?.canGoForward() ?? false };
  }

  goBack(): boolean {
    const history = this.activeContents?.navigationHistory;
    if (!history?.canGoBack()) return false;
    history.goBack();
    return true;
  }

  goForward(): boolean {
    const history = this.activeContents?.navigationHistory;
    if (!history?.canGoForward()) return false;
    history.goForward();
    return true;
  }

  /** Reload a tab; from the can't-reach page that means the page it was on. */
  reload(tab = this.activeTab, ignoreCache = false): void {
    const contents = tab?.view?.webContents;
    if (!tab || !contents) return;
    if (this.host.isOfflinePage(contents.getURL())) contents.loadURL(tab.url).catch(() => undefined);
    else if (ignoreCache) contents.reloadIgnoringCache();
    else contents.reload();
  }

  zoom(direction: 1 | -1 | 0): void {
    const contents = this.activeContents;
    if (!contents) return;
    contents.setZoomLevel(direction === 0 ? 0 : Math.min(4, Math.max(-3, contents.getZoomLevel() + direction * 0.5)));
    this.refresh();
  }

  /** Home, in the active tab: the page goes there itself when it can, so the app doesn't load again. */
  goHome(): void {
    const tab = this.activeTab;
    const contents = tab?.view?.webContents;
    if (!tab || !contents) return;
    if (tab.page) contents.send('weldsuite:tabs:navigate', '/');
    else contents.loadURL(`${this.host.appUrl()}/`).catch(() => undefined);
  }
}

/** A view's web contents; undefined once it's destroyed, whatever the typings say. */
function contentsOf(view: WebContentsView): WebContents | undefined {
  const contents = view.webContents as WebContents | undefined;
  return contents?.isDestroyed() ? undefined : contents;
}

export function savedTab({ url, title, icon, app, pinned }: SavedTab): SavedTab {
  return { url, title, icon, app, pinned };
}
