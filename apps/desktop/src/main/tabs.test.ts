import { describe, expect, it } from 'vitest';
import { ClosedTabs, TabList, tabLabel, type TabLike } from './tabs';

function list(spec: string): TabList<TabLike> {
  // "1p 2p 3 4*": ids, p for pinned, * for the active one.
  const tabs = new TabList<TabLike>();
  for (const part of spec.split(' ')) {
    tabs.add({ id: Number.parseInt(part, 10), pinned: part.includes('p') }, { activate: part.includes('*') });
  }
  return tabs;
}

const show = (tabs: TabList<TabLike>) =>
  tabs.all.map((t) => `${t.id}${t.pinned ? 'p' : ''}${t.id === tabs.activeId ? '*' : ''}`).join(' ');

describe('TabList', () => {
  it('makes the first tab active and keeps it so when others open behind it', () => {
    expect(show(list('1 2 3'))).toBe('1* 2 3');
  });

  it('keeps pinned tabs first wherever a tab is added', () => {
    const tabs = list('1p 2*');
    tabs.add({ id: 3, pinned: false }, { index: 0 });
    tabs.add({ id: 4, pinned: true }, { index: 9 });
    expect(show(tabs)).toBe('1p 4p 3 2*');
  });

  it('closing the active tab goes right, then left, and to a pinned tab last', () => {
    const tabs = list('1p 2 3* 4');
    tabs.remove(3);
    expect(show(tabs)).toBe('1p 2 4*');
    tabs.remove(4);
    expect(show(tabs)).toBe('1p 2*');
    tabs.remove(2);
    expect(show(tabs)).toBe('1p*');
    tabs.remove(1);
    expect(tabs.activeId).toBeNull();
  });

  it('closing another tab leaves the active one alone', () => {
    const tabs = list('1 2* 3');
    tabs.remove(1);
    expect(show(tabs)).toBe('2* 3');
    expect(tabs.remove(99)).toBeNull();
  });

  it('moves a tab within its own group', () => {
    const tabs = list('1p 2p 3* 4 5');
    expect(tabs.move(3, 4)).toBe(true);
    expect(show(tabs)).toBe('1p 2p 4 5 3*');
    tabs.move(5, 0);
    expect(show(tabs)).toBe('1p 2p 5 4 3*');
    tabs.move(1, 4);
    expect(show(tabs)).toBe('2p 1p 5 4 3*');
    expect(tabs.move(2, 0)).toBe(false);
    expect(tabs.move(4, Number.NaN)).toBe(false);
  });

  it('pins after the pinned ones and unpins before the rest', () => {
    const tabs = list('1p 2 3*');
    expect(tabs.setPinned(3, true)).toBe(true);
    expect(show(tabs)).toBe('1p 3p* 2');
    expect(tabs.setPinned(3, true)).toBe(false);
    tabs.setPinned(1, false);
    expect(show(tabs)).toBe('3p* 1 2');
  });

  it('steps round the ends', () => {
    const tabs = list('1* 2 3');
    expect(tabs.step(1)?.id).toBe(2);
    expect(tabs.step(-1)?.id).toBe(3);
    tabs.activate(3);
    expect(tabs.step(1)?.id).toBe(1);
  });
});

describe('ClosedTabs', () => {
  it('gives back the last closed first and forgets the oldest', () => {
    const closed = new ClosedTabs<string>(2);
    for (const tab of ['a', 'b', 'c']) closed.push(tab);
    expect(closed.list()).toEqual(['c', 'b']);
    expect(closed.take(1)).toBe('b');
    expect(closed.take(-1)).toBeNull();
    expect(closed.pop()).toBe('c');
    expect(closed.pop()).toBeNull();
  });
});

describe('tabLabel', () => {
  it('is the page part of the title', () => {
    expect(tabLabel('People · WeldCRM · WeldSuite')).toBe('People');
    expect(tabLabel('WeldSuite')).toBe('WeldSuite');
    expect(tabLabel('')).toBe('WeldSuite');
  });
});
