import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { menuBar, pageMenu, tabListMenu, tabMenu, type TabMenuActions } from './menus';
import type { ShellMenu } from './shell-menu';
import { shellText, type ShellString } from './strings';

const text = (key: ShellString, values?: Record<string, string>) => shellText('en-GB', key, values);
const labels = (items: MenuItemConstructorOptions[]) => items.map((item) => (item.type === 'separator' ? '-' : (item.label ?? item.role)));
const find = (items: MenuItemConstructorOptions[], label: string) => items.find((item) => item.label === label)!;

const own = (menu: ShellMenu) => menu.map((item) => item?.label ?? '-');
const pick = (menu: ShellMenu, label: string) => menu.find((item) => item?.label === label)!;

const actions = (): TabMenuActions => ({
  newTab: vi.fn(),
  duplicate: vi.fn(),
  togglePinned: vi.fn(),
  moveToNewWindow: vi.fn(),
  reload: vi.fn(),
  copyLink: vi.fn(),
  close: vi.fn(),
  closeOthers: vi.fn(),
  reopen: vi.fn(),
  openInBrowser: vi.fn(),
  setGroup: vi.fn(),
  closeGroup: vi.fn(),
  manageGroups: vi.fn(),
});
const app = { web: false, group: null, groups: [], canMakeGroup: false };

describe('tabMenu', () => {
  it('has everything a tab can do', () => {
    const items = tabMenu({ pinned: false, only: false, hasOthersToClose: true, canReopen: true, ...app }, actions(), text);
    expect(own(items)).toEqual([
      'New tab', 'Duplicate tab', 'Pin tab', 'Move tab to new window', '-',
      'Reload', 'Copy link', '-',
      'Close tab', 'Close other tabs', 'Reopen closed tab',
    ]);
    expect(items.every((item) => item?.enabled !== false)).toBe(true);
    expect(items.every((item) => item === null || item.icon)).toBe(true);
  });

  it('greys out what makes no sense for this tab', () => {
    const items = tabMenu({ pinned: true, only: true, hasOthersToClose: false, canReopen: false, ...app }, actions(), text);
    expect(pick(items, 'Unpin tab')).toBeDefined();
    for (const label of ['Move tab to new window', 'Close other tabs', 'Reopen closed tab']) {
      expect(pick(items, label).enabled).toBe(false);
    }
  });

  it('adds the browser for a website, and its groups', () => {
    const act = actions();
    const groups = [{ id: 'g1', name: 'Acme', color: 'blue' as const }, { id: 'g2', name: 'R&D', color: 'red' as const }];
    const tab = { pinned: false, only: false, hasOthersToClose: true, canReopen: true, web: true, group: 'g1', groups, canMakeGroup: true };
    const items = tabMenu(tab, act, text);
    expect(own(items)).toEqual(expect.arrayContaining(['Open in browser', 'Add to group', 'Remove from group', 'Close group', 'Tab groups…']));
    const others = pick(items, 'Add to group').submenu!;
    expect(others).toMatchObject([{ label: 'R&D', color: 'red' }]);
    others[0]!.click!();
    expect(act.setGroup).toHaveBeenCalledWith('g2');
  });
});

describe('tabListMenu', () => {
  it('marks the open tab and shows the icons', () => {
    const activate = vi.fn();
    const items = tabListMenu([{ id: 4, title: 'R&D', active: false, icon: null, web: false }, { id: 5, title: 'Inbox', active: true, icon: 'data:,', web: false }], activate);
    expect(items).toMatchObject([{ label: 'R&D', checked: false, icon: 'weldsuite' }, { label: 'Inbox', checked: true, image: 'data:,' }]);
    items[0]!.click!();
    expect(activate).toHaveBeenCalledWith(4);
  });
});

describe('pageMenu', () => {
  const page = {
    linkURL: '',
    isEditable: false,
    selectionText: '',
    misspelledWord: '',
    dictionarySuggestions: [] as string[],
    editFlags: { canUndo: false, canRedo: false, canCut: true, canCopy: true, canPaste: true, canDelete: true, canSelectAll: true, canEditRichly: false },
  };
  const noop = { openLinkInTab: vi.fn(), openLinkBeside: vi.fn(), openLinkInBrowser: vi.fn(), copyText: vi.fn(), replaceMisspelling: vi.fn(), addToDictionary: vi.fn() };
  const build = (params: Partial<typeof page>, opts: object = {}) =>
    labels(pageMenu({ ...page, ...params }, { opensInApp: false, website: false, besides: false, ...opts }, noop, text));

  it('is empty on the page itself', () => {
    expect(build({})).toEqual([]);
  });

  it('offers what fits where a link goes', () => {
    expect(build({ linkURL: 'https://x/' }, { opensInApp: true })).toEqual(['Open link in new tab', 'Copy link']);
    expect(build({ linkURL: 'https://x/' }, { website: true, besides: true })).toEqual([
      'Open link in new tab', 'Open link next to this page', 'Open link in browser', 'Copy link',
    ]);
    expect(build({ linkURL: 'https://x/', selectionText: 'x' })).toEqual(['Copy link', '-', 'Copy']);
  });

  it('puts spelling above editing in a field', () => {
    expect(build({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the'] })).toEqual([
      'the', 'Add to dictionary', '-', 'Cut', 'Copy', 'Paste', 'Select all',
    ]);
  });
});

describe('menuBar', () => {
  it('has the macOS menus, in Dutch on a Dutch Mac', () => {
    const run = vi.fn();
    const bar = menuBar('WeldSuite', 'app.weldsuite.eu', { run, changeServer: vi.fn(), checkForUpdates: vi.fn() }, text);
    expect(labels(bar)).toEqual(['WeldSuite', 'File', 'Edit', 'View', 'Go', 'Window', 'Help']);
    const file = bar[1]!.submenu as MenuItemConstructorOptions[];
    expect(labels(file)).toEqual(['New tab', 'New window', 'Reopen closed tab', 'Open app…', '-', 'Print…', '-', 'Close tab', 'Close window']);
    (find(file, 'Close tab').click as () => void)();
    expect(run).toHaveBeenCalledWith('close-tab');
    const dutch = menuBar('WeldSuite', 'x', { run, changeServer: vi.fn(), checkForUpdates: null }, (key, values) => shellText('nl', key, values));
    expect(labels(dutch).slice(1)).toEqual(['Bestand', 'Bewerken', 'Weergave', 'Ga', 'Venster', 'Help']);
  });
});
