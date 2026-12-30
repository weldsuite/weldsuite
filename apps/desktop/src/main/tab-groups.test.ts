import { describe, expect, it } from 'vitest';
import { TabGroups, readGroups, type TabGroup } from './tab-groups';

const readTab = (tab: unknown) => (typeof tab === 'string' ? tab : null);
const group = (id: string, extra: object = {}) => ({ id, name: 'Acme', color: 'green', record: null, closedTabs: ['a'], ...extra });

describe('readGroups', () => {
  it('reads back a group, and leaves out what isn’t one', () => {
    const record = { type: 'project', id: 'p1', name: 'Launch' };
    expect(readGroups([group('g1', { record }), group('g1'), group('../x'), group('g2', { name: ' ' }), null], readTab, 10)).toEqual([group('g1', { record })]);
    expect(readGroups('no', readTab, 10)).toEqual([]);
  });

  it('checks the colour, the record and the tabs', () => {
    const [read] = readGroups([group('g1', { color: 'url(x)', record: { type: 'user', id: 'u', name: 'x' }, closedTabs: ['a', 7, 'b', 'c'] })], readTab, 3);
    expect(read).toMatchObject({ color: 'blue', record: null, closedTabs: ['a', 'b'] });
  });
});

describe('TabGroups', () => {
  it('gives each new group a colour of its own', () => {
    const groups = new TabGroups<string>();
    const colors = ['1', '2', '3'].map((id) => {
      const color = groups.nextColor();
      groups.add({ ...(group(id) as TabGroup<string>), color });
      return color;
    });
    expect(new Set(colors).size).toBe(3);
    groups.remove('2');
    expect(groups.nextColor()).toBe(colors[1]);
    expect(groups.get('2')).toBeNull();
  });
});
