import { ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { pageAgent, type PageCommand } from '@weldsuite/weldpass-fill/page-agent';
import { PANEL_SECTIONS, type PanelSection } from '../shared/shell-state';
import { isAppPage } from './links';
import { MAX_PAGE_TEXT, readPageText } from './page-text';
import { isObject, shortText } from './read';
import { contentsOf, savedTab, type PanelState, type ShellWindow, type Tab } from './shell-window';
import { TabGroups, readGroupColor, readGroupId, readGroupRecord, type TabGroup } from './tab-groups';
import { readMessageId, type SavedTab } from './tab-session';
import { addressWarning, browserReason, fileNameFor, parseWebUrl, type LinksOpen } from './web-pages';
import { clearWebData, readUpTo } from './web-session';
import { runInPage } from './web-view';

/**
 * The browser side of the shell: tab groups, and what the platform's pages may
 * ask about websites (`weldsuiteDesktop.browser`). Any page of the server may
 * open a link; only a window's panel may read, save or fill the website next
 * to it, and only that one.
 */
type IpcEvent = Electron.IpcMainInvokeEvent | Electron.IpcMainEvent;

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_SHARED_TABS = 30;

export interface BrowserDeps {
  windows(): Iterable<ShellWindow>;
  allTabs(): Tab[];
  /** The app tab a message came from, when it shows the app's own page. */
  appTabOf(event: IpcEvent): Tab | null;
  /** Whether a message came from the app's own page, in a tab or the panel. */
  fromApp(event: IpcEvent): boolean;
  appUrl(): string;
  currentWindow(): ShellWindow | null;
  changed(): void;
}

type Group = TabGroup<SavedTab>;

export class Browser {
  readonly groups = new TabGroups<SavedTab>();

  constructor(private readonly deps: BrowserDeps) {}

  // ---------------------------------------------------------------- groups

  private tabsOf(id: string): Tab[] {
    return this.deps.allTabs().filter((tab) => tab.group === id);
  }

  panelGroups(): PanelState['groups'] {
    return this.groups.all.map(({ closedTabs, ...group }) => {
      const open = this.tabsOf(group.id);
      return { ...group, open: open.length > 0, tabs: (open.length > 0 ? open : closedTabs).map(({ url, title }) => ({ url, title })) };
    });
  }

  /** The groups worth keeping: a group ends when its last tab is closed on its own. */
  prune(): readonly Group[] {
    this.groups.replaceAll(this.groups.all.filter((group) => group.closedTabs.length > 0 || this.tabsOf(group.id).length > 0));
    return this.groups.all;
  }

  assign(tab: Tab, id: string | null): void {
    if (id !== null && !this.groups.get(id)) return;
    tab.group = id;
    const { tabs } = tab.window;
    const last = tabs.all.filter((other) => other !== tab && other.group === id).at(-1);
    // Together in the strip; `move` counts places without the tab itself.
    if (id !== null && last) tab.window.move(tab.id, tabs.all.filter((other) => other !== tab).indexOf(last) + 1);
    this.changed();
  }

  /** Close a group's tabs and keep them with it. A page someone chooses to stay on stays. */
  async close(id: string): Promise<void> {
    const group = this.groups.get(id);
    const open = this.tabsOf(id);
    if (!group || open.length === 0) return;
    group.closedTabs = open.map(savedTab);
    for (const tab of open) {
      if (!(await tab.window.close(tab.id))) {
        // Still open, so it isn't a closed group.
        group.closedTabs = [];
        break;
      }
    }
    this.changed();
  }

  private open(group: Group, window: ShellWindow): void {
    const [open] = this.tabsOf(group.id);
    if (open) {
      open.window.activate(open.id);
      open.window.focus();
      return;
    }
    const tabs = group.closedTabs.map((tab) => window.restore({ ...tab, group: group.id, pinned: false }));
    group.closedTabs = [];
    if (tabs[0]) window.activate(tabs[0].id);
    this.changed();
  }

  private changed(): void {
    for (const window of this.deps.windows()) window.refresh();
    this.deps.changed();
  }

  private create(value: Record<string, unknown>): Group | null {
    const record = readGroupRecord(value.record);
    const name = shortText(value.name, 100) ?? record?.name ?? null;
    if (!name) return null;
    const group: Group = {
      id: randomUUID(),
      name,
      color: value.color === undefined ? this.groups.nextColor() : readGroupColor(value.color),
      record,
      closedTabs: [],
    };
    this.groups.add(group);
    return group;
  }

  /** A group of tabs that are open in this window. */
  private createWith(window: ShellWindow, action: Record<string, unknown>): boolean {
    const ids = Array.isArray(action.tabIds) ? action.tabIds : [];
    const tabs = ids.map((id) => window.tabs.get(Number(id))).filter((tab) => tab !== null);
    const group = tabs.length > 0 ? this.create(action) : null;
    if (group) for (const tab of tabs) this.assign(tab, group.id);
    return group !== null;
  }

  /** What the panel's group page does. True when it did. */
  private groupAction(window: ShellWindow, action: unknown): boolean {
    if (!isObject(action)) return false;
    if (action.type === 'create') return this.createWith(window, action);
    if (action.type === 'assign') {
      const tab = window.tabs.get(Number(action.tabId));
      if (tab) this.assign(tab, readGroupId(action.id));
      return tab !== null;
    }
    const group = this.groups.get(readGroupId(action.id));
    if (!group) return false;
    switch (action.type) {
      case 'update':
        group.name = shortText(action.name, 100) ?? group.name;
        if (action.color !== undefined) group.color = readGroupColor(action.color);
        break;
      case 'close':
        void this.close(group.id);
        return true;
      case 'open':
        this.open(group, window);
        return true;
      case 'remove':
        for (const tab of this.tabsOf(group.id)) tab.group = null;
        this.groups.remove(group.id);
        break;
      default:
        return false;
    }
    this.changed();
    return true;
  }

  /** Tabs a colleague shared. Suspicious addresses, and pages for the person's own browser, are left out. */
  private openShared(window: ShellWindow, value: unknown): { opened: number; skipped: number } {
    const wanted = isObject(value) && Array.isArray(value.tabs) ? value.tabs.slice(0, MAX_SHARED_TABS) : [];
    const tabs = wanted.flatMap((tab): Array<Pick<SavedTab, 'kind' | 'url' | 'title'>> => {
      if (!isObject(tab) || typeof tab.url !== 'string') return [];
      const title = shortText(tab.title, 200);
      if (isAppPage(tab.url, this.deps.appUrl())) return [{ kind: 'app', url: tab.url, title: title ?? 'WeldSuite' }];
      const url = parseWebUrl(tab.url);
      if (!url || addressWarning(url) || browserReason(url, this.deps.appUrl())) return [];
      return [{ kind: 'web', url: url.href, title: title ?? url.host }];
    });
    const group = isObject(value) && tabs.length > 0 ? this.create(value) : null;
    if (!group) return { opened: 0, skipped: wanted.length };
    group.closedTabs = tabs.map((tab) => ({ ...tab, icon: null, app: null, pinned: false, source: null, group: group.id }));
    this.open(group, window);
    return { opened: tabs.length, skipped: wanted.length - tabs.length };
  }

  // ------------------------------------------------------------------- ipc

  /** The window whose panel a message came from. */
  private panelOf(event: IpcEvent): ShellWindow | null {
    if (!this.deps.fromApp(event)) return null;
    return [...this.deps.windows()].find((window) => window.isPanel(event.sender)) ?? null;
  }

  private windowOf(event: IpcEvent): ShellWindow | null {
    return this.deps.appTabOf(event)?.window ?? this.panelOf(event);
  }

  /** The website next to the panel, when it's still the one the panel means. */
  private pageFor(event: IpcEvent, tabId: unknown): Tab | null {
    const window = this.panelOf(event);
    const tab = typeof tabId === 'number' ? (window?.tabs.get(tabId) ?? null) : null;
    return tab?.kind === 'web' && tab.view && !tab.web.failure ? tab : null;
  }

  registerIpc(): void {
    const handle = (name: string, answer: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
      ipcMain.handle(`weldsuite:browser:${name}`, answer);

    handle('open', async (event, url, options) => {
      const window = this.windowOf(event);
      if (!window || typeof url !== 'string' || !parseWebUrl(url)) return false;
      const opts = isObject(options) ? options : {};
      if (!(await window.confirmAddress(url))) return false;
      const how: LinksOpen | undefined = opts.beside === true ? 'beside' : undefined;
      const from = this.deps.appTabOf(event) ?? window.webTab;
      const tab = window.openLink(url, { from, background: opts.background === true, how });
      const messageId = readMessageId(opts.messageId);
      if (tab?.source && messageId) tab.source = { ...tab.source, messageId };
      return true;
    });
    handle('open-shared', (event, value) => {
      const window = this.windowOf(event);
      return window ? this.openShared(window, value) : { opened: 0, skipped: 0 };
    });
    handle('clear-data', async (event) => {
      if (!this.windowOf(event)) return false;
      await clearWebData();
      return true;
    });
    handle('show-panel', (event, section) => {
      const window = this.windowOf(event);
      if (!window || !(section === null || PANEL_SECTIONS.includes(section as PanelSection))) return false;
      window.showPanel(section as PanelSection | null);
      return true;
    });

    // From here on: a window's panel only.
    handle('state', (event) => this.panelOf(event)?.panelState() ?? null);
    handle('group', (event, action) => {
      const window = this.panelOf(event);
      return window ? this.groupAction(window, action) : false;
    });
    handle('read', async (event, tabId) => {
      const contents = this.pageFor(event, tabId)?.view?.webContents;
      return contents ? runInPage(contents, readPageText, MAX_PAGE_TEXT).catch(() => null) : null;
    });
    handle('capture', async (event, tabId) => {
      const tab = this.pageFor(event, tabId);
      return tab ? capture(tab).catch(() => null) : null;
    });
    handle('login', async (event, tabId, value) => {
      const tab = this.pageFor(event, tabId);
      const command = readLoginCommand(value);
      const contents = tab?.view && contentsOf(tab.view);
      const url = contents ? parseWebUrl(contents.getURL()) : null;
      if (!contents || !command || !url) return { status: 'no-fields' };
      const safe = url.protocol === 'https:' || url.hostname === 'localhost';
      // The agent checks the origin once more, in the page itself.
      if (!safe || url.origin !== command.expectedOrigin) return { status: 'origin-mismatch' };
      return runInPage(contents, pageAgent, command).catch(() => ({ status: 'no-fields' }));
    });
  }
}

/** Only looking for a login form and filling it: the panel never reads what someone typed. */
function readLoginCommand(value: unknown): PageCommand | null {
  if (!isObject(value) || typeof value.expectedOrigin !== 'string') return null;
  const { expectedOrigin, username, password } = value;
  if (value.kind === 'probe') return { kind: 'probe', expectedOrigin };
  if (value.kind !== 'fill-login' || typeof username !== 'string') return null;
  return { kind: 'fill-login', expectedOrigin, username, password: typeof password === 'string' ? password : null };
}

/** The page as a file: a PDF as it is, anything else printed to one. Null when it's too large. */
async function capture(tab: Tab): Promise<{ name: string; type: string; data: Uint8Array } | null> {
  const contents = tab.view!.webContents;
  const type = await runInPage(contents, () => document.contentType);
  let data: Uint8Array | null;
  if (type === 'application/pdf') {
    const response = await contents.session.fetch(contents.getURL());
    data = response.ok ? await readUpTo(response, MAX_FILE_BYTES) : null;
  } else {
    data = await contents.printToPDF({ printBackground: true, pageSize: 'A4' });
  }
  if (!data || data.length > MAX_FILE_BYTES) return null;
  return { name: fileNameFor(tab.title.replace(/\.pdf$/i, ''), 'pdf'), type: 'application/pdf', data };
}
