/**
 * The tabs of one window as a list: their order, which one is active, and
 * what happens to both when a tab opens, closes, moves or is pinned. No
 * Electron in here (shell-window.ts owns the views), so the rules are tested
 * on their own (tabs.test.ts).
 *
 * Pinned tabs always come first.
 */
export interface TabLike {
  readonly id: number;
  pinned: boolean;
}

export class TabList<T extends TabLike> {
  private items: T[] = [];
  private active: number | null = null;

  get all(): readonly T[] {
    return this.items;
  }

  get size(): number {
    return this.items.length;
  }

  get activeId(): number | null {
    return this.active;
  }

  get activeTab(): T | null {
    return this.active === null ? null : this.get(this.active);
  }

  get(id: number): T | null {
    return this.items.find((tab) => tab.id === id) ?? null;
  }

  indexOf(id: number): number {
    return this.items.findIndex((tab) => tab.id === id);
  }

  private get pinnedCount(): number {
    return this.items.filter((tab) => tab.pinned).length;
  }

  /** The nearest index a tab may have: pinned ones before the rest. */
  private clamp(index: number, pinned: boolean, pinnedCount: number, count: number): number {
    const [low, high] = pinned ? [0, pinnedCount] : [pinnedCount, count];
    return Math.min(Math.max(index, low), high);
  }

  /** Add a tab, at the end unless `index` says otherwise. The first one becomes active. */
  add(tab: T, opts: { index?: number; activate?: boolean } = {}): void {
    const index = this.clamp(opts.index ?? this.items.length, tab.pinned, this.pinnedCount, this.items.length);
    this.items.splice(index, 0, tab);
    if (opts.activate || this.active === null) this.active = tab.id;
  }

  activate(id: number): boolean {
    if (!this.get(id)) return false;
    this.active = id;
    return true;
  }

  /**
   * Take a tab out. When it was the active one, its right-hand neighbour
   * takes over, else the left-hand one; a neighbour that isn't pinned goes
   * before a pinned one.
   */
  remove(id: number): T | null {
    const index = this.indexOf(id);
    if (index < 0) return null;
    const [removed] = this.items.splice(index, 1);
    if (this.active === id) {
      const right = this.items[index];
      const left = this.items[index - 1];
      const next = removed!.pinned ? (right ?? left) : [right, left].find((tab) => tab && !tab.pinned) ?? right ?? left;
      this.active = next?.id ?? null;
    }
    return removed!;
  }

  /** Move a tab to `index` in the list as it is without that tab. */
  move(id: number, index: number): boolean {
    const from = this.indexOf(id);
    if (from < 0 || !Number.isInteger(index)) return false;
    const [tab] = this.items.splice(from, 1);
    const to = this.clamp(index, tab!.pinned, this.pinnedCount, this.items.length);
    this.items.splice(to, 0, tab!);
    return to !== from;
  }

  /** Pin (last of the pinned ones) or unpin (first of the rest). */
  setPinned(id: number, pinned: boolean): boolean {
    const tab = this.get(id);
    if (!tab || tab.pinned === pinned) return false;
    this.items = this.items.filter((other) => other !== tab);
    const boundary = this.pinnedCount;
    tab.pinned = pinned;
    this.items.splice(boundary, 0, tab);
    return true;
  }

  /** The tab `delta` places from the active one, round the ends. */
  step(delta: number): T | null {
    if (this.active === null || this.items.length === 0) return null;
    const count = this.items.length;
    const index = (((this.indexOf(this.active) + delta) % count) + count) % count;
    return this.items[index] ?? null;
  }
}

/** Most recently closed first; the oldest fall off the end. */
export class ClosedTabs<T> {
  private items: T[] = [];

  constructor(private readonly limit = 25) {}

  push(tab: T): void {
    this.items = [tab, ...this.items].slice(0, this.limit);
  }

  pop(): T | null {
    return this.items.shift() ?? null;
  }

  take(index: number): T | null {
    if (!Number.isInteger(index) || index < 0) return null;
    return this.items.splice(index, 1)[0] ?? null;
  }

  list(): readonly T[] {
    return this.items;
  }

  clear(): void {
    this.items = [];
  }
}

/**
 * The label of a tab from its page's title: "People · WeldCRM · WeldSuite"
 * says "People".
 */
export function tabLabel(pageTitle: string): string {
  const [first = ''] = pageTitle.split(' · ');
  return first.trim() || 'WeldSuite';
}
