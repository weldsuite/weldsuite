import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
import type { ShellCommand } from '../shared/shortcuts';
import type { ShellString } from './strings';
import type { GroupColor } from './tab-groups';

/**
 * The shell's native menus as templates: a tab's context menu, the list of
 * all tabs, the page's own context menu, and the macOS menu bar. What they do
 * comes in as callbacks, so the templates are tested without a window
 * (menus.test.ts).
 */
type Text = (key: ShellString, values?: Record<string, string>) => string;
type Template = MenuItemConstructorOptions[];

const SEPARATOR: MenuItemConstructorOptions = { type: 'separator' };

/** `Ctrl+T` here, `⌘T` on macOS: shown in the menu; the keys themselves are handled in shortcuts.ts. */
function hint(accelerator: string): Pick<MenuItemConstructorOptions, 'accelerator' | 'registerAccelerator'> {
  return { accelerator, registerAccelerator: false };
}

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
): Template {
  const { group } = tab;
  const others = tab.groups.filter(({ id }) => id !== group);
  const grouping: Template = [
    ...(others.length > 0
      ? [{ label: text('addToGroup'), submenu: others.map(({ id, name }) => ({ label: escapeLabel(name), click: () => actions.setGroup(id) })) }]
      : []),
    ...(group
      ? [
          { label: text('leaveGroup'), click: () => actions.setGroup(null) },
          { label: text('closeGroup'), click: () => actions.closeGroup(group) },
        ]
      : []),
    ...(tab.canMakeGroup ? [{ label: text('groups'), click: actions.manageGroups }] : []),
  ];
  return [
    { label: text('newTab'), click: actions.newTab, ...hint('CmdOrCtrl+T') },
    { label: text('duplicateTab'), click: actions.duplicate },
    { label: text(tab.pinned ? 'unpinTab' : 'pinTab'), click: actions.togglePinned },
    { label: text('moveTab'), click: actions.moveToNewWindow, enabled: !tab.only },
    SEPARATOR,
    { label: text('reload'), click: actions.reload, ...hint('CmdOrCtrl+R') },
    { label: text('copyLink'), click: actions.copyLink },
    ...(tab.web ? [{ label: text('openInBrowser'), click: actions.openInBrowser }] : []),
    ...(grouping.length > 0 ? [SEPARATOR, ...grouping] : []),
    SEPARATOR,
    { label: text('closeTab'), click: actions.close, ...hint('CmdOrCtrl+W') },
    { label: text('closeOtherTabs'), click: actions.closeOthers, enabled: tab.hasOthersToClose },
    { label: text('reopenTab'), click: actions.reopen, enabled: tab.canReopen, ...hint('CmdOrCtrl+Shift+T') },
  ];
}

export function tabListMenu(
  tabs: ReadonlyArray<{ id: number; title: string; active: boolean; icon?: MenuItemConstructorOptions['icon'] }>,
  activate: (id: number) => void,
): Template {
  return tabs.map((tab) => ({
    label: escapeLabel(tab.title),
    // Windows shows either the icon or the check mark, so the open tab keeps the mark.
    ...(tab.active ? { type: 'checkbox' as const, checked: true } : { icon: tab.icon }),
    click: () => activate(tab.id),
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
