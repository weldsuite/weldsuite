import { BrowserWindow, Menu, WebContentsView, clipboard, dialog, screen, shell, type WebContents } from 'electron';
import type { Area, PanelSection, TitlebarBrowser, TitlebarState, TitlebarTheme } from '../shared/shell-state';
import { reservedCommand, type ShellCommand } from '../shared/shortcuts';
import { TITLEBAR_HEIGHT, windowAreas, type Areas } from './areas';
import { classifyWindowOpen, isAppPage, isExternalUrl, isServerPage, mailLinkPage } from './links';
import { MenuLayer } from './menu-layer';
import { pageMenu, tabListMenu, tabMenu } from './menus';
import type { Navigation } from './origins';
import type { ShellString } from './strings';
import type { TabGroup, TabGroups } from './tab-groups';
import { readMessageId, readRatio, type Bounds, type SavedTab, type SavedWindow, type TabSource } from './tab-session';
import { TabList, tabLabel, type ClosedTabs } from './tabs';
import { addressParts, addressWarning, browserReason, parseWebUrl, searchAddress, typedAddress, type BrowserReason, type LinksOpen } from './web-pages';
import { createWebView, WebState } from './web-view';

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
 * One tab: a page of the server, or a website, in a web view of its own. The
 * view is made the first time the tab is shown, so a restored window loads one page, not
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
  /** The tab it was opened from: closing it goes back there. */
  openerId: number | null;
  /** What only a website's tab has (web-view.ts); untouched on an app tab. */
  web: WebState;
}

export interface NewTab extends Partial<SavedTab> {
  url: string;
  openerId?: number | null;
  /** The app tab that sent the person to this site and wants them back (web-view.ts). */
  returnTo?: number | null;
}

export interface LinkOptions {
  /** The tab the link was on. */
  from?: Tab | null;
  background?: boolean;
  /** Instead of the person's setting. */
  how?: LinksOpen;
  returnTo?: number | null;
}

/** What the panel's page gets to know (`weldsuiteDesktop.browser.panel`). */
export interface PanelState {
  section: PanelSection | null;
  page: {
    tabId: number;
    url: string;
    title: string;
    source: TabSource | null;
    loading: boolean;
    failed: boolean;
    /** Goes up with every page the tab shows. */
    version: number;
  } | null;
  tabs: Array<{ id: number; url: string; title: string; web: boolean; active: boolean; group: string | null }>;
  groups: Array<Omit<TabGroup<SavedTab>, 'closedTabs'> & { open: boolean; tabs: Array<{ url: string; title: string }> }>;
}

/** What a window needs from the app around it (index.ts). */
export interface ShellHost {
  text(key: ShellString, values?: Record<string, string>): string;
  appUrl(): string;
  /** The platform's "new tab" page; null while no page has named it (signed out, or an older server). */
  newTabUrl(): string | null;
  /** The platform's page for the panel at the right; null like `newTabUrl`. */
  panelUrl(): string | null;
  linksOpen(): LinksOpen;
  groups: TabGroups<SavedTab>;
  panelGroups(): PanelState['groups'];
  /** Put a tab in a group, or in none. */
  assignGroup(tab: Tab, group: string | null): void;
  closeGroup(id: string): void;
  findTab(id: number): Tab | null;
  preload(name: 'index' | 'titlebar' | 'menu'): string;
  shellPageUrl(page: 'titlebar' | 'offline' | 'menu', query?: Record<string, string>): string;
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
  /** The menus of the title bar, drawn over the whole window. */
  readonly menu: MenuLayer;
  private stateQueued = false;
  private closeConfirmed = false;
  /** An app page and a website next to each other, whichever of the two is active. */
  private split: { app: number; web: number; ratio: number } | null = null;
  private lastAppTab: number | null = null;
  private panel: { section: PanelSection | null; view: WebContentsView | null } = { section: null, view: null };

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
    this.menu = new MenuLayer(win, {
      preload: host.preload('menu'),
      url: host.shellPageUrl('menu'),
      theme: () => host.theme(),
      watchKeys: (contents) => this.watchKeys(contents, () => this),
      toggled: (open) => {
        if (!this.destroyed) this.titlebar.send('weldsuite:titlebar:menu-open', open);
      },
    });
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
      this.menu.hide();
      this.layout();
      this.host.changed();
    };
    win.on('resize', relayout);
    win.on('move', () => {
      this.menu.hide();
      this.host.changed();
    });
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
      if (this.menu.open) this.menu.focus();
      else this.activeContents?.focus();
      this.refresh();
    });
    win.on('blur', () => {
      this.menu.hide();
      this.refresh();
    });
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
      if (this.panel.view) contentsOf(this.panel.view)?.close();
      this.panel.view = null;
      this.menu.drop();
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
    // The pointer is at the tabs: a menu may be next.
    contents.once('input-event', () => void this.menu.prepare());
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
  watchKeys(contents: WebContents, window: () => ShellWindow): void {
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
    for (const tab of this.tabs.all) if (tab.kind === 'app') tab.view?.setBackgroundColor(theme.background);
    this.panel.view?.setBackgroundColor(theme.background);
    if (!isMac) this.browserWindow.setTitleBarOverlay(this.overlay(theme));
    this.refresh();
  }

  layout(): void {
    if (this.destroyed || !this.activeTab) return;
    const { width, height } = this.browserWindow.getContentBounds();
    // Bounds can be empty before the window is shown, and a view laid out in
    // nothing keeps that size.
    if (width <= 0 || height <= 0) return;
    const areas = this.areas();
    const pages = this.pages();
    const full = pages.find((tab) => tab.htmlFullScreen);
    const areaOf = (tab: Tab) => {
      if (full) return tab === full ? { x: 0, y: 0, width, height } : null;
      return pages.includes(tab) && !tab.web.failure ? areas[tab.kind] : null;
    };
    for (const tab of this.tabs.all) if (tab.view) place(tab.view, areaOf(tab));
    if (this.panel.view) place(this.panel.view, full ? null : areas.panel);
  }

  /** The active tab, and the one next to it. */
  private pages(): Tab[] {
    const active = this.activeTab;
    if (!active) return [];
    const other = this.pageBeside(active);
    return other ? [active, other] : [active];
  }

  private pageBeside(tab: Tab): Tab | null {
    if (this.split?.app === tab.id) return this.tabs.get(this.split.web);
    if (this.split?.web === tab.id) return this.tabs.get(this.split.app);
    return null;
  }

  private areas(): Areas {
    const { width, height } = this.browserWindow.getContentBounds();
    const active = this.activeTab;
    const beside = active ? this.pageBeside(active) : null;
    const hasWeb = active?.kind === 'web' || beside !== null;
    const { section } = this.panel;
    return windowAreas({
      width,
      height,
      active: active?.kind ?? 'app',
      ratio: beside ? this.split!.ratio : null,
      note: this.pages().some((tab) => tab.kind === 'web' && tab.web.note !== null),
      panel: section !== null && this.host.panelUrl() !== null && (hasWeb || section === 'groups'),
    });
  }

  /** The website on screen: the active tab, or the one next to it. */
  get webTab(): Tab | null {
    if (!this.areas().web) return null;
    return this.pages().find((tab) => tab.kind === 'web') ?? null;
  }

  /** Send the title bar its state, once however many things changed. */
  refresh(): void {
    if (this.stateQueued) return;
    this.stateQueued = true;
    setImmediate(() => {
      this.stateQueued = false;
      if (this.destroyed) return;
      this.titlebar.send('weldsuite:titlebar-state', this.state());
      this.panel.view?.webContents.send('weldsuite:browser:state', this.panelState());
    });
  }

  state(): TitlebarState {
    const { text } = this.host;
    const active = this.activeTab;
    const pages = this.pages();
    const areas = this.areas();
    const app = areas.app ? pages.find((tab) => tab.kind === 'app') : undefined;
    const zoom = app?.view?.webContents.getZoomFactor() ?? 1;
    const web = this.webTab;
    return {
      tabs: this.tabs.all.map((tab) => ({
        id: tab.id,
        title: tab.title,
        icon: tab.icon,
        badge: tab.badge,
        pinned: tab.pinned,
        web: tab.kind === 'web',
        beside: tab !== active && pages.includes(tab) && areas[tab.kind] !== null,
        group: tab.group,
      })),
      groups: this.host.groups.all.map(({ id, name, color }) => ({ id, name, color })),
      activeId: this.tabs.activeId,
      theme: this.host.theme(),
      railWidth: Math.round((app?.page?.railWidth ?? 0) * zoom),
      nav: active?.kind === 'app' && !active.page && active.settled ? this.navState() : null,
      browser: web ? this.browserState(web) : null,
      areas: { toolbar: areas.toolbar, web: areas.web, divider: areas.divider },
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
        browser: text('browser'),
        address: text('address'),
        notSecure: text('notSecure'),
        openInBrowser: text('openInBrowser'),
        divider: text('divider'),
        tryAgain: text('tryAgain'),
        customer: text('customer'),
        agent: text('agent'),
        passwords: text('logins'),
      },
    };
  }

  private browserState(tab: Tab): TitlebarBrowser {
    const { text } = this.host;
    const url = parseWebUrl(tab.url);
    const warning = url && addressWarning(url);
    const failure = tab.web.failure;
    return {
      tabId: tab.id,
      url: tab.url,
      ...addressParts(tab.url),
      secure: url?.protocol === 'https:',
      warning: warning ? { title: text('suspicious'), detail: text(`warning-${warning}`) } : null,
      note: tab.web.note,
      loading: tab.view?.webContents.isLoadingMainFrame() ?? false,
      ...this.navState(tab),
      failure: failure
        ? { title: text(failure === 'crashed' ? 'crashTitle' : 'failTitle', { host: url?.host ?? '' }), detail: failure === 'crashed' ? '' : failure }
        : null,
      beside: this.besideButton(tab),
      panel: this.host.panelUrl() !== null,
      section: this.panel.section,
    };
  }

  private besideButton(tab: Tab): TitlebarBrowser['beside'] {
    if (this.pageBeside(tab)) return { on: true, label: this.host.text('besideOff') };
    const app = this.appTabFor(tab);
    return app && { on: false, label: this.host.text('besideOn', { page: app.title }) };
  }

  panelState(): PanelState {
    const web = this.webTab;
    return {
      section: this.panel.section,
      page: web && {
        tabId: web.id,
        url: web.url,
        title: web.title,
        source: web.source,
        loading: web.view?.webContents.isLoadingMainFrame() ?? false,
        failed: web.web.failure !== null,
        version: web.web.version,
      },
      tabs: this.tabs.all.map((tab) => ({
        id: tab.id,
        url: tab.url,
        title: tab.title,
        web: tab.kind === 'web',
        active: tab.id === this.tabs.activeId,
        group: tab.group,
      })),
      groups: this.host.panelGroups(),
    };
  }

  tabsChanged(): void {
    this.refresh();
    this.host.changed();
  }

  save(): SavedWindow {
    return {
      bounds: this.browserWindow.getNormalBounds(),
      maximized: this.browserWindow.isMaximized(),
      active: Math.max(0, this.tabs.indexOf(this.tabs.activeId ?? -1)),
      tabs: this.tabs.all.map(savedTab),
      split: this.split && {
        app: this.tabs.indexOf(this.split.app),
        web: this.tabs.indexOf(this.split.web),
        ratio: this.split.ratio,
      },
    };
  }

  // ------------------------------------------------------------------ tabs

  /** Open a tab, in front unless `background`. After the active one when `beside`, else at the end. */
  open({ returnTo = null, ...tab }: NewTab, opts: { background?: boolean; beside?: boolean; index?: number } = {}): Tab {
    const created = this.newTab(tab, returnTo);
    const beside = opts.beside ? this.tabs.indexOf(this.tabs.activeId ?? -1) + 1 : undefined;
    this.tabs.add(created, { index: opts.index ?? beside });
    if (opts.background) {
      // Opened with a middle click: loads now, like a browser's.
      this.load(created);
      this.layout();
      this.tabsChanged();
    } else {
      this.activate(created.id);
    }
    return created;
  }

  /** Put a saved tab in the strip without loading it. */
  restore(tab: SavedTab): Tab {
    const created = this.newTab(tab, null);
    this.tabs.add(created);
    this.tabsChanged();
    return created;
  }

  /** Two saved tabs next to each other again, by their place in the strip. */
  restoreSplit(split: SavedWindow['split']): void {
    const app = split && this.tabs.all[split.app];
    const web = split && this.tabs.all[split.web];
    if (app && web) this.split = { app: app.id, web: web.id, ratio: split.ratio };
  }

  private newTab(tab: Omit<NewTab, 'returnTo'>, returnTo: number | null): Tab {
    return {
      kind: 'app',
      title: 'WeldSuite',
      icon: null,
      app: null,
      pinned: false,
      source: null,
      group: null,
      openerId: null,
      ...tab,
      id: nextTabId++,
      window: this,
      view: null,
      badge: false,
      page: null,
      settled: false,
      htmlFullScreen: false,
      picker: { ready: false, pending: new Map() },
      web: new WebState(returnTo),
    };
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
    if (tab.kind === 'app') this.lastAppTab = tab.id;
    for (const page of this.pages()) this.load(page);
    this.layout();
    if (this.browserWindow.isFocused()) tab.view?.webContents.focus();
    this.tabsChanged();
  }

  /** The person clicked into the other of two pages. */
  pageFocused(tab: Tab): void {
    if (tab.id === this.tabs.activeId || !this.pages().includes(tab)) return;
    this.tabs.activate(tab.id);
    if (tab.kind === 'app') this.lastAppTab = tab.id;
    this.layout();
    this.tabsChanged();
  }

  private load(tab: Tab): void {
    if (tab.view) return;
    tab.view = tab.kind === 'web' ? createWebView(tab, this.host) : this.createView(tab);
    tab.view.setVisible(false);
    tab.view.webContents.on('focus', () => tab.window.pageFocused(tab));
    this.browserWindow.contentView.addChildView(tab.view);
    tab.view.webContents.loadURL(tab.url).catch(() => undefined);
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
    this.takeOut(tab);
    if (this.tabs.size === 0) this.openNewTab();
    else this.activate(this.tabs.activeId!);
    return true;
  }

  /** Out of the strip. After the active one comes the page next to it, or the one it was opened from. */
  private takeOut(tab: Tab): void {
    const beside = this.pageBeside(tab);
    const next = beside ?? (tab.openerId === null ? null : this.tabs.get(tab.openerId));
    const wasActive = tab.id === this.tabs.activeId;
    if (beside) this.split = null;
    this.tabs.remove(tab.id);
    if (wasActive && next) this.tabs.activate(next.id);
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
    this.split = null;
    this.dropPanel();
    this.open({ url });
  }

  private remember(tab: Tab): void {
    if (tab.kind === 'app') {
      if (tab.url === this.newTabUrl() || !isAppPage(tab.url, this.host.appUrl())) return;
      if (new URL(tab.url).pathname.startsWith('/auth/') || mailLinkPage(tab.url, this.host.appUrl())) return;
    }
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
    if (tab.kind === 'app') tab.view?.webContents.send('weldsuite:tabs:state', { pinned: tab.pinned });
  }

  move(id: number, index: number): void {
    if (this.tabs.move(id, index)) this.host.changed();
    this.refresh();
  }

  /** The live view goes along, so the page keeps its state. */
  moveToWindow(id: number, target: ShellWindow, index?: number): void {
    const tab = this.tabs.get(id);
    if (!tab || target === this) return;
    this.takeOut(tab);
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
  viewGone(tab: Tab, view: WebContentsView): void {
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

  // ---------------------------------------------------------- two pages, and the panel

  /** The page of WeldSuite a website can go next to: the one it came from, else the last one looked at. */
  private appTabFor(web: Tab): Tab | null {
    const candidates = [web.openerId, this.lastAppTab].map((id) => (id === null ? null : this.tabs.get(id)));
    return candidates.find((tab) => tab?.kind === 'app') ?? this.tabs.all.find((tab) => tab.kind === 'app') ?? null;
  }

  showBeside(app: Tab, web: Tab): void {
    this.split = { app: app.id, web: web.id, ratio: this.split?.ratio ?? 0.5 };
    this.activate(this.tabs.activeId!);
  }

  toggleBeside(): void {
    const web = this.webTab;
    if (!web) return;
    const app = this.appTabFor(web);
    if (this.pageBeside(web)) {
      this.split = null;
      this.activate(web.id);
    } else if (app) {
      this.showBeside(app, web);
    }
  }

  /** The line between two pages was dragged to `x`. */
  setDivider(x: number): void {
    const { app, web } = this.areas();
    if (!this.split || !app || !web) return;
    this.split.ratio = readRatio(x / (web.x + web.width));
    this.layout();
    this.tabsChanged();
  }

  showPanel(section: PanelSection | null): void {
    const url = this.host.panelUrl();
    this.panel.section = url ? section : null;
    if (url && section && !this.panel.view) {
      const view = this.createPanel();
      this.panel.view = view;
      this.browserWindow.contentView.addChildView(view);
      view.webContents.loadURL(url).catch(() => this.dropPanel());
    }
    this.layout();
    if (section && this.browserWindow.isFocused()) this.panel.view?.webContents.focus();
    else if (!section) this.activeContents?.focus();
    this.refresh();
  }

  togglePanel(section: PanelSection): void {
    this.showPanel(this.panel.section === section ? null : section);
  }

  isPanel(contents: WebContents): boolean {
    return this.panel.view?.webContents === contents;
  }

  private dropPanel(): void {
    const { view } = this.panel;
    this.panel = { section: null, view: null };
    if (!view || this.destroyed) return;
    this.browserWindow.contentView.removeChildView(view);
    contentsOf(view)?.close();
    this.layout();
    this.refresh();
  }

  /** The panel is a page of the server with the bridge, and it never shows anything else. */
  private createPanel(): WebContentsView {
    const view = new WebContentsView({ webPreferences: this.appPreferences() });
    view.setBackgroundColor(this.host.theme().background);
    const contents = view.webContents;
    contents.setWindowOpenHandler((details) => this.handleWindowOpen(details, null));
    const stay = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      if (!event.isMainFrame || isAppPage(event.url, this.host.appUrl())) return;
      event.preventDefault();
      // A mail address or phone number of the record it shows.
      if (isExternalUrl(event.url) && !parseWebUrl(event.url)) void shell.openExternal(event.url);
    };
    contents.on('will-navigate', stay);
    contents.on('will-redirect', stay);
    const closeWhenSignedOut = (url: string) => {
      if (isAppPage(url, this.host.appUrl()) && new URL(url).pathname.startsWith('/auth/')) this.dropPanel();
    };
    contents.on('did-navigate', (_event, url) => closeWhenSignedOut(url));
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) closeWhenSignedOut(url);
    });
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) this.dropPanel();
    });
    contents.on('render-process-gone', () => this.dropPanel());
    contents.on('context-menu', (_event, params) => this.showPageMenu(contents, params, null));
    this.watchKeys(contents, () => this);
    return view;
  }

  // ------------------------------------------------------------------ websites

  /**
   * Open a link to another website: in a tab, next to the page, or in the
   * person's own browser. Sign-in, payment and meeting pages always go to
   * their own browser.
   */
  openLink(url: string, opts: LinkOptions = {}): Tab | null {
    const target = parseWebUrl(url);
    if (!target) return null;
    const how = opts.how ?? this.host.linksOpen();
    if (how === 'browser' || browserReason(target, this.host.appUrl())) {
      void shell.openExternal(target.href);
      return null;
    }
    const from = opts.from ?? null;
    const tab = this.open(
      {
        kind: 'web',
        url: target.href,
        title: target.host,
        source: from && this.sourceFor(from),
        group: from?.group ?? null,
        openerId: from?.id ?? null,
        returnTo: opts.returnTo,
      },
      { beside: true, background: opts.background },
    );
    if (how === 'beside' && !opts.background && from?.kind === 'app' && from.window === this) this.showBeside(from, tab);
    return tab;
  }

  /** Where a link on `tab` came from. A website's own links keep the page it was opened from. */
  private sourceFor(tab: Tab): TabSource | null {
    if (tab.kind === 'web') return tab.source;
    const link = mailLinkPage(tab.url, this.host.appUrl());
    if (link && tab.source) return { ...tab.source, messageId: readMessageId(link.messageId) };
    return { url: tab.url, title: tab.title, app: tab.app, messageId: null };
  }

  /** Whether to open an address that looks suspicious; asks with the real address. */
  async confirmAddress(url: string): Promise<boolean> {
    const target = parseWebUrl(url);
    const warning = target && addressWarning(target);
    if (!warning) return true;
    const { text } = this.host;
    const { response } = await dialog.showMessageBox(this.browserWindow, {
      type: 'warning',
      title: 'WeldSuite',
      message: text('suspiciousTitle', { host: target.host }),
      detail: [text(`warning-${warning}`), target.href.slice(0, 500)].join('\n\n'),
      buttons: [text('cancel'), text('openAnyway')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return response === 1;
  }

  private async followLink(url: string, opts: LinkOptions): Promise<void> {
    if ((await this.confirmAddress(url)) && !this.destroyed) this.openLink(url, opts);
  }

  /** What someone typed in the address field: an address, or something to look up. False when it's neither. */
  goTo(text: string): boolean {
    const tab = this.webTab;
    const url = typedAddress(text) ?? searchAddress(text);
    if (!tab || !url) return false;
    if (isAppPage(url, this.host.appUrl())) {
      this.open({ url }, { beside: true });
      return true;
    }
    const reason = browserReason(new URL(url), this.host.appUrl());
    if (reason) {
      void shell.openExternal(url);
      this.showNote(tab, reason, new URL(url).host);
      return true;
    }
    tab.view?.webContents.loadURL(url).catch(() => undefined);
    tab.view?.webContents.focus();
    return true;
  }

  focusAddress(): void {
    if (!this.webTab) return;
    this.titlebar.focus();
    this.titlebar.send('weldsuite:titlebar:focus-address');
  }

  openInBrowser(): void {
    if (this.webTab) void shell.openExternal(this.webTab.url);
  }

  private showNote(tab: Tab, reason: BrowserReason | 'stopped', host: string): void {
    tab.web.note = this.host.text(`note-${reason}`, { host });
    this.layout();
    this.refresh();
  }

  /**
   * A page of the server sends its tab to another site: WeldMail's link check
   * forwarding the reader, or a connection being set up. The site never loads
   * in the tab itself, where it would have the bridge.
   */
  private leaveApp(tab: Tab, url: string): void {
    if (!mailLinkPage(tab.url, this.host.appUrl())) {
      // It wants the person back afterwards, in this tab.
      this.openLink(url, { from: tab, how: 'tab', returnTo: tab.id });
      return;
    }
    const opener = tab.openerId === null ? null : this.tabs.get(tab.openerId);
    const web = this.openLink(url, { from: tab, how: this.host.linksOpen() === 'browser' ? 'browser' : 'tab' });
    if (web) web.openerId = opener?.id ?? null;
    if (web && opener?.kind === 'app' && this.host.linksOpen() === 'beside') this.showBeside(opener, web);
    void this.close(tab.id);
  }

  /** The flow an app tab sent to this website is done: that tab goes on with it. */
  private returned(tab: Tab, url: string): boolean {
    const back = tab.web.returnTo === null ? null : this.host.findTab(tab.web.returnTo);
    if (!back?.view || !isServerPage(url, this.host.appUrl())) return false;
    back.view.webContents.loadURL(url).catch(() => undefined);
    void this.close(tab.id).then(() => back.window.activate(back.id));
    return true;
  }

  /**
   * A website wants to go somewhere else in its tab. True when the shell takes
   * it from here: back to the app tab that sent it, a page of WeldSuite, or a
   * page for the person's own browser.
   */
  webNavigation(tab: Tab, url: string): boolean {
    const server = this.host.appUrl();
    if (this.returned(tab, url)) return true;
    const target = parseWebUrl(url);
    if (!target) return false;
    const inApp = isAppPage(url, server);
    const reason = inApp ? null : browserReason(target, server);
    if (!inApp && !reason) return false;
    this.sendOn(tab, target, reason);
    return true;
  }

  /** Open a page a website went to, in the app (`reason` null) or in the person's own browser. */
  private sendOn(tab: Tab, target: URL, reason: BrowserReason | null): void {
    const first = tab.web.version === 0;
    // Its own doing: a page can't keep opening things while nobody touches it.
    const allowed = first || tab.web.usedRecently();
    if (allowed) {
      if (!reason) this.open({ url: target.href, openerId: tab.id }, { beside: true });
      // Signing in has to start on the site itself, in the browser that finishes it.
      else void shell.openExternal(reason === 'sign-in' ? tab.url : target.href);
    }
    if (first) void this.close(tab.id);
    else if (reason) this.showNote(tab, allowed ? reason : 'stopped', target.host);
  }

  /** A website opens a window: a tab, and only when someone clicked. */
  webWindowOpen(tab: Tab, { url, disposition }: Electron.HandlerDetails): void {
    if (!tab.web.usedRecently()) return;
    const background = disposition === 'background-tab';
    if (isAppPage(url, this.host.appUrl())) this.open({ url, openerId: tab.id }, { beside: true, background });
    else if (parseWebUrl(url)) this.openLink(url, { from: tab, how: 'tab', background });
    else if (isExternalUrl(url)) void shell.openExternal(url);
  }

  // ------------------------------------------------------------------ page

  private appPreferences(): Electron.WebPreferences {
    return {
      preload: this.host.preload('index'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      spellcheck: true,
    };
  }

  private createView(tab: Tab): WebContentsView {
    const view = new WebContentsView({ webPreferences: this.appPreferences() });
    view.setBackgroundColor(this.host.theme().background);
    const contents = view.webContents;
    // The tab may move to another window, so its handlers go through `tab.window`.
    contents.setWindowOpenHandler((details) => tab.window.handleWindowOpen(details, tab));
    contents.on('did-create-window', (child) => {
      // A window the page opened for itself: a link in it goes to the browser.
      this.keepToOwnPages(child.webContents, (url) => void shell.openExternal(url));
      child.webContents.setWindowOpenHandler(({ url }) => {
        if (isExternalUrl(url)) void shell.openExternal(url);
        return { action: 'deny' };
      });
    });

    this.keepToOwnPages(contents, (url) => tab.window.leaveApp(tab, url));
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
    contents.on('context-menu', (_event, params) => tab.window.showPageMenu(contents, params, tab));
    this.watchKeys(contents, () => tab.window);
    return view;
  }

  /**
   * Another site never loads in a page of the server: it would have the
   * bridge. `leave` takes the person there; identity providers and mail links
   * go to the system (origins.ts). Frames inside a page go where they like.
   */
  private keepToOwnPages(contents: WebContents, leave: (url: string) => void): void {
    const guard = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      const decision = event.isMainFrame ? this.host.decideNavigation(event.url) : 'stay';
      if (decision === 'stay') return;
      event.preventDefault();
      if (decision === 'site') leave(event.url);
      else if (decision === 'external') void shell.openExternal(event.url);
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
  }

  private pageMoved(tab: Tab, url: string): void {
    // The can't-reach page and a sign-in elsewhere aren't where the tab is.
    if (isAppPage(url, this.host.appUrl())) tab.url = url;
    // Signed out: the next person doesn't get to see what this one had open.
    if (isAppPage(url, this.host.appUrl()) && new URL(url).pathname === '/auth/login') this.host.closedTabs.clear();
    tab.window.tabsChanged();
  }

  /** `from`: the tab it was on; null for the panel. */
  private handleWindowOpen(details: Electron.HandlerDetails, from: Tab | null): Electron.WindowOpenHandlerResponse {
    const target = classifyWindowOpen(details, this.host.appUrl());
    if (target.kind === 'external') {
      void shell.openExternal(target.url);
    } else if (target.kind === 'web') {
      void this.followLink(target.url, { from, background: target.background });
    } else if (target.kind === 'tab') {
      this.open(
        { url: target.url, source: from && this.sourceFor(from), group: from?.group ?? null, openerId: from?.id ?? null },
        { beside: true, background: target.background },
      );
    } else if (target.kind === 'window') {
      // The page keeps a handle on a window it sized itself (WeldSlides' presenter view).
      if (target.popup) return { action: 'allow', overrideBrowserWindowOptions: { icon: this.host.icon(), autoHideMenuBar: true } };
      this.host.openWindow({ near: this }).open({ url: target.url });
    }
    return { action: 'deny' };
  }

  /** The page has unsaved changes and is about to go: leave or stay. */
  confirmLeave(event: Electron.Event): void {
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

  /** `from`: the tab it's on; null for the panel. */
  showPageMenu(contents: WebContents, params: Electron.ContextMenuParams, from: Tab | null): void {
    const link = params.linkURL;
    const website = parseWebUrl(link) !== null && !isServerPage(link, this.host.appUrl());
    const template = pageMenu(
      params,
      { opensInApp: isAppPage(link, this.host.appUrl()), website, besides: website && from?.kind === 'app' },
      {
        openLinkInTab: (url) => {
          if (website) void this.followLink(url, { from, how: 'tab', background: true });
          else this.open({ url, openerId: from?.id ?? null }, { beside: true, background: true });
        },
        openLinkBeside: (url) => void this.followLink(url, { from, how: 'beside' }),
        openLinkInBrowser: (url) => void this.followLink(url, { from, how: 'browser' }),
        copyText: (value) => clipboard.writeText(value),
        replaceMisspelling: (word) => contents.replaceMisspelling(word),
        addToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
      },
      this.host.text,
    );
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window: this.browserWindow });
  }

  // ----------------------------------------------------------------- menus

  showTabMenu(id: number, at: Electron.Point, keyboard: boolean): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const menu = tabMenu(
      {
        pinned: tab.pinned,
        only: this.tabs.size === 1,
        hasOthersToClose: this.tabs.all.some((other) => other !== tab && !other.pinned),
        canReopen: this.host.closedTabs.list().length > 0,
        web: tab.kind === 'web',
        group: tab.group,
        groups: this.host.panelGroups().filter((group) => group.open),
        canMakeGroup: this.host.panelUrl() !== null,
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
        openInBrowser: () => void shell.openExternal(tab.url),
        setGroup: (group) => this.host.assignGroup(tab, group),
        closeGroup: (group) => this.host.closeGroup(group),
        manageGroups: () => {
          this.activate(id);
          this.showPanel('groups');
        },
      },
      this.host.text,
    );
    void this.menu.show(menu, { name: tab.title, at, keyboard });
  }

  showTabList(at: Electron.Point, keyboard: boolean): void {
    const tabs = this.tabs.all.map((tab) => ({
      id: tab.id,
      title: tab.title,
      active: tab.id === this.tabs.activeId,
      icon: tab.icon,
      web: tab.kind === 'web',
    }));
    void this.menu.show(tabListMenu(tabs, (id) => this.activate(id)), { name: this.host.text('allTabs'), at, keyboard });
  }

  // ------------------------------------------------------------ navigation

  navState(tab = this.activeTab): { canGoBack: boolean; canGoForward: boolean } {
    const history = tab?.view?.webContents.navigationHistory;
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
    if (tab.web.failure) contents.loadURL(tab.url).catch(() => undefined);
    else if (this.host.isOfflinePage(contents.getURL())) contents.loadURL(tab.url).catch(() => undefined);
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
    if (tab.kind === 'web') this.open({ url: `${this.host.appUrl()}/` });
    else if (tab.page) contents.send('weldsuite:tabs:navigate', '/');
    else contents.loadURL(`${this.host.appUrl()}/`).catch(() => undefined);
  }
}

/** A view's web contents; undefined once it's destroyed, whatever the typings say. */
export function contentsOf(view: WebContentsView): WebContents | undefined {
  const contents = view.webContents as WebContents | undefined;
  return contents?.isDestroyed() ? undefined : contents;
}

export function savedTab({ kind, url, title, icon, app, pinned, source, group }: SavedTab): SavedTab {
  return { kind, url, title, icon, app, pinned, source, group };
}

/** Show a view in its area; hide it without one. */
function place(view: WebContentsView, area: Area | null): void {
  if (area) view.setBounds(area);
  view.setVisible(area !== null);
}
