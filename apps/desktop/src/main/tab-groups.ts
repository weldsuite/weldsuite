import { isObject, shortText } from './read';

/**
 * Tab groups: the tabs of one customer or project, together under a name. A
 * tab names its group; a group that was closed keeps its tabs, to open again
 * later. Kept in the session file (tab-session.ts). No Electron in here.
 */
export const GROUP_COLORS = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'red', 'gray'] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];

/** The customer or project a group is about. */
export interface GroupRecord {
  type: 'company' | 'project';
  id: string;
  name: string;
}

export interface TabGroup<T> {
  id: string;
  name: string;
  color: GroupColor;
  record: GroupRecord | null;
  /** The tabs it had when it was closed; empty while it's open. */
  closedTabs: T[];
}

const MAX_GROUPS = 100;

export function readGroupColor(value: unknown): GroupColor {
  return GROUP_COLORS.find((color) => color === value) ?? 'blue';
}

export function readGroupRecord(value: unknown): GroupRecord | null {
  if (!isObject(value) || (value.type !== 'company' && value.type !== 'project')) return null;
  const id = shortText(value.id, 64);
  const name = shortText(value.name, 200);
  return id && name ? { type: value.type, id, name } : null;
}

export function readGroupId(value: unknown): string | null {
  return typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : null;
}

export function readGroups<T>(value: unknown, readTab: (tab: unknown) => T | null, maxTabs: number): TabGroup<T>[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, MAX_GROUPS).flatMap((group): TabGroup<T>[] => {
    if (!isObject(group)) return [];
    const id = readGroupId(group.id);
    const name = shortText(group.name, 100);
    if (!id || !name || seen.has(id)) return [];
    seen.add(id);
    const tabs = Array.isArray(group.closedTabs) ? group.closedTabs.slice(0, maxTabs) : [];
    return [
      {
        id,
        name,
        color: readGroupColor(group.color),
        record: readGroupRecord(group.record),
        closedTabs: tabs.map(readTab).filter((tab) => tab !== null),
      },
    ];
  });
}

/** The groups of the app, most recently made first. */
export class TabGroups<T> {
  private items: TabGroup<T>[] = [];

  get all(): readonly TabGroup<T>[] {
    return this.items;
  }

  get(id: string | null): TabGroup<T> | null {
    return this.items.find((group) => group.id === id) ?? null;
  }

  add(group: TabGroup<T>): void {
    this.items = [group, ...this.items.filter((other) => other.id !== group.id)].slice(0, MAX_GROUPS);
  }

  remove(id: string): void {
    this.items = this.items.filter((group) => group.id !== id);
  }

  replaceAll(groups: TabGroup<T>[]): void {
    this.items = groups;
  }

  /** The colour used least, so groups next to each other differ. */
  nextColor(): GroupColor {
    const uses = (color: GroupColor) => this.items.filter((group) => group.color === color).length;
    return GROUP_COLORS.reduce((best, color) => (uses(color) < uses(best) ? color : best));
  }
}
