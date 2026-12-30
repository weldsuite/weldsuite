import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
import type { ShellCommand } from '../shared/shortcuts';
import type { ShellMenu } from './shell-menu';
import type { ShellString } from './strings';
import type { GroupColor } from './tab-groups';

/**
 * The shell's menus as templates. A tab's context menu and the list of all tabs
 * have WeldSuite's own look (menu-layer.ts); the page's context menu and the
 * macOS menu bar are the system's. What they do comes in as callbacks, so the
 * templates are tested without a window (menus.test.ts).
 */
type Text = (key: ShellString, values?: Record<string, string>) => string;
type Template = MenuItemConstructorOptions[];

const SEPARATOR: MenuItemConstructorOptions = { type: 'separator' };

export interface TabMenuActions {
  newTab(): void;
  duplicate(): void;
  togglePinned(): void;
  moveToNewWindow(): void;
  reload(): void;
  copyLink(): void;
  close(): void;
  closeOthers(): void;
  reopen(): void;
  openInBrowser(): void;
  setGroup(id: string | null): void;
  closeGroup(id: string): void;
  /** The panel's page for groups: make one, share it, open a closed one. */
  manageGroups(): void;
}

export function tabMenu(
  tab: {
    pinned: boolean;
    only: boolean;
    hasOthersToClose: boolean;
    canReopen: boolean;
    web: boolean;
    group: string | null;
    /** The open groups. */
    groups: ReadonlyArray<{ id: string; name: string; color: GroupColor }>;
    canMakeGroup: boolean;
  },
  actions: TabMenuActions,
  text: Text,
): ShellMenu {
  const { group } = tab;
  const others = tab.groups.filter(({ id }) => id !== group);
  const grouping: ShellMenu = [
    ...(others.length > 0
      ? [
          {
            label: text('addToGroup'),
            icon: 'add-to-group' as const,
            submenu: others.map(({ id, name, color }) => ({ label: name, color, click: () => actions.setGroup(id) })),
          },
        ]
      : []),
    ...(group
      ? [
          { label: text('leaveGroup'), icon: 'leave-group' as const, click: () => actions.setGroup(null) },
          { label: text('closeGroup'), icon: 'close-group' as const, click: () => actions.closeGroup(group) },
        ]
      : []),
    ...(tab.canMakeGroup ? [{ label: text('groups'), icon: 'groups' as const, click: actions.manageGroups }] : []),
  ];
  return [
    { label: text('newTab'), icon: 'new-tab', click: actions.newTab, keys: 'CmdOrCtrl+T' },
    { label: text('duplicateTab'), icon: 'duplicate', click: actions.duplicate },
    { label: text(tab.pinned ? 'unpinTab' : 'pinTab'), icon: tab.pinned ? 'unpin' : 'pin', click: actions.togglePinned },
    { label: text('moveTab'), icon: 'window', click: actions.moveToNewWindow, enabled: !tab.only },
    null,
    { label: text('reload'), icon: 'reload', click: actions.reload, keys: 'CmdOrCtrl+R' },
    { label: text('copyLink'), icon: 'link', click: actions.copyLink },
    ...(tab.web ? [{ label: text('openInBrowser'), icon: 'browser' as const, click: actions.openInBrowser }] : []),
    ...(grouping.length > 0 ? [null, ...grouping] : []),
    null,
    { label: text('closeTab'), icon: 'close', click: actions.close, keys: 'CmdOrCtrl+W' },
    { label: text('closeOtherTabs'), icon: 'close-others', click: actions.closeOthers, enabled: tab.hasOthersToClose },
    { label: text('reopenTab'), icon: 'reopen', click: actions.reopen, enabled: tab.canReopen, keys: 'CmdOrCtrl+Shift+T' },
  ];
}

export function tabListMenu(
  tabs: ReadonlyArray<{ id: number; title: string; active: boolean; icon: string | null; web: boolean }>,
  activate: (id: number) => void,
): ShellMenu {
  return tabs.map(({ id, title, active, icon, web }) => ({
    label: title,
    // Without one of its own it gets the one its tab shows.
    ...(icon ? { image: icon } : { icon: web ? ('website' as const) : ('weldsuite' as const) }),
    checked: active,
    click: () => activate(id),
  }));
}

/** A single `&` in a menu label marks the next letter as its access key. */
function escapeLabel(label: string): string {
  return label.replaceAll('&', '&&');
}

export interface PageMenuActions {
  openLinkInTab(url: string): void;
  openLinkBeside(url: string): void;
  openLinkInBrowser(url: string): void;
  copyText(text: string): void;
  replaceMisspelling(word: string): void;
  addToDictionary(word: string): void;
}

/**
 * The context menu where a page has none of its own: spelling and editing in
 * a field, copy on a selection, open and copy on a link. Empty elsewhere: a
 * desktop app shows no menu there.
 */
export function pageMenu(
  params: Pick<ContextMenuParams, 'linkURL' | 'isEditable' | 'selectionText' | 'misspelledWord' | 'dictionarySuggestions' | 'editFlags'>,
  opts: { opensInApp: boolean; website: boolean; besides: boolean },
  actions: PageMenuActions,
  text: Text,
): Template {
  const groups: Template[] = [];
  if (params.misspelledWord) {
    groups.push([
      ...params.dictionarySuggestions.slice(0, 5).map((word) => ({ label: escapeLabel(word), click: () => actions.replaceMisspelling(word) })),
      { label: text('addToDictionary'), click: () => actions.addToDictionary(params.misspelledWord) },
    ]);
  }
  if (params.linkURL) {
    groups.push([
      ...(opts.opensInApp || opts.website ? [{ label: text('openLinkInTab'), click: () => actions.openLinkInTab(params.linkURL) }] : []),
      ...(opts.besides ? [{ label: text('openLinkBeside'), click: () => actions.openLinkBeside(params.linkURL) }] : []),
      ...(opts.website ? [{ label: text('openLinkInBrowser'), click: () => actions.openLinkInBrowser(params.linkURL) }] : []),
      { label: text('copyLink'), click: () => actions.copyText(params.linkURL) },
    ]);
  }
  if (params.isEditable) {
    groups.push([
      { label: text('cut'), role: 'cut', enabled: params.editFlags.canCut },
      { label: text('copy'), role: 'copy', enabled: params.editFlags.canCopy },
      { label: text('paste'), role: 'paste', enabled: params.editFlags.canPaste },
      { label: text('selectAll'), role: 'selectAll', enabled: params.editFlags.canSelectAll },
    ]);
  } else if (params.selectionText.trim()) {
    groups.push([{ label: text('copy'), role: 'copy' }]);
  }
  return groups.flatMap((group, index) => (index === 0 ? group : [SEPARATOR, ...group]));
}

export interface MenuBarActions {
  run(command: ShellCommand | 'home' | 'open-app' | 'print' | 'help'): void;
  changeServer(): void;
  /** Null for a build a store updates. */
  checkForUpdates: (() => void) | null;
}

/** macOS's menu bar. Windows and Linux have none: their title bar holds the tabs. */
export function menuBar(appName: string, serverHost: string, actions: MenuBarActions, text: Text): Template {
  const item = (
    key: ShellString,
    command: Parameters<MenuBarActions['run']>[0],
    accelerator?: string,
  ): MenuItemConstructorOptions => ({ label: text(key), accelerator, click: () => actions.run(command) });
  return [
    {
      label: appName,
      submenu: [
        { role: 'about' },
        SEPARATOR,
        { label: text('server', { host: serverHost }), enabled: false },
        { label: text('changeServer'), click: actions.changeServer },
        ...(actions.checkForUpdates ? [{ label: text('checkForUpdates'), click: actions.checkForUpdates }] : []),
        SEPARATOR,
        { role: 'services' },
        SEPARATOR,
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        SEPARATOR,
        { role: 'quit' },
      ],
    },
    {
      label: text('menuFile'),
      submenu: [
        item('newTab', 'new-tab', 'Cmd+T'),
        item('newWindow', 'new-window', 'Cmd+N'),
        item('reopenTab', 'reopen-tab', 'Shift+Cmd+T'),
        item('openApp', 'open-app', 'Cmd+O'),
        SEPARATOR,
        item('print', 'print', 'Cmd+P'),
        SEPARATOR,
        item('closeTab', 'close-tab', 'Cmd+W'),
        item('closeWindow', 'close-window', 'Shift+Cmd+W'),
      ],
    },
    { label: text('menuEdit'), role: 'editMenu' },
    {
      label: text('menuView'),
      submenu: [
        item('reload', 'reload', 'Cmd+R'),
        SEPARATOR,
        item('actualSize', 'zoom-reset', 'Cmd+0'),
        item('zoomIn', 'zoom-in', 'Cmd+Plus'),
        item('zoomOut', 'zoom-out', 'Cmd+-'),
        SEPARATOR,
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: text('menuGo'),
      submenu: [
        item('back', 'back', 'Cmd+['),
        item('forward', 'forward', 'Cmd+]'),
        SEPARATOR,
        item('home', 'home', 'Shift+Cmd+H'),
      ],
    },
    {
      label: text('menuWindow'),
      role: 'window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        SEPARATOR,
        item('nextTab', 'next-tab', 'Ctrl+Tab'),
        item('previousTab', 'previous-tab', 'Ctrl+Shift+Tab'),
        SEPARATOR,
        { role: 'front' },
      ],
    },
    { label: text('menuHelp'), role: 'help', submenu: [item('helpDocs', 'help')] },
  ];
}
