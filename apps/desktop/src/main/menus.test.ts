import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { menuBar, pageMenu, tabListMenu, tabMenu, type TabMenuActions } from './menus';
import { shellText, type ShellString } from './strings';

const text = (key: ShellString, values?: Record<string, string>) => shellText('en-GB', key, values);
const labels = (items: MenuItemConstructorOptions[]) => items.map((item) => (item.type === 'separator' ? '-' : (item.label ?? item.role)));
const find = (items: MenuItemConstructorOptions[], label: string) => items.find((item) => item.label === label)!;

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
});

describe('tabMenu', () => {
  it('has everything a tab can do', () => {
    const items = tabMenu({ pinned: false, only: false, hasOthersToClose: true, canReopen: true }, actions(), text);
    expect(labels(items)).toEqual([
      'New tab', 'Duplicate tab', 'Pin tab', 'Move tab to new window', '-',
      'Reload', 'Copy link', '-',
      'Close tab', 'Close other tabs', 'Reopen closed tab',
    ]);
    expect(items.every((item) => item.enabled !== false)).toBe(true);
  });

  it('greys out what makes no sense for this tab', () => {
    const items = tabMenu({ pinned: true, only: true, hasOthersToClose: false, canReopen: false }, actions(), text);
    expect(find(items, 'Unpin tab')).toBeDefined();
    for (const label of ['Move tab to new window', 'Close other tabs', 'Reopen closed tab']) {
      expect(find(items, label).enabled).toBe(false);
    }
  });
});

describe('tabListMenu', () => {
  it('marks the open tab and keeps an ampersand as text', () => {
    const activate = vi.fn();
    const items = tabListMenu([{ id: 4, title: 'R&D', active: false }, { id: 5, title: 'Inbox', active: true }], activate);
    expect(items[0]?.label).toBe('R&&D');
    expect(items[1]).toMatchObject({ type: 'checkbox', checked: true });
    (items[0]!.click as () => void)();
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
  const noop = { openLinkInTab: vi.fn(), copyText: vi.fn(), replaceMisspelling: vi.fn(), addToDictionary: vi.fn() };
  const build = (params: Partial<typeof page>, opensInApp = false) => labels(pageMenu({ ...page, ...params }, { opensInApp }, noop, text));

  it('is empty on the page itself', () => {
    expect(build({})).toEqual([]);
  });

  it('offers a link as a tab only when it is a page of the app', () => {
    expect(build({ linkURL: 'https://x/' }, true)).toEqual(['Open link in new tab', 'Copy link']);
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
