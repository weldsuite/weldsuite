/**
 * Remembers the order a user gave a table's columns ("Move left" / "Move
 * right"), per grid and per browser, like the sort (`use-persisted-grid-sort`):
 * the saved grid view on the server has a fixed shape (column visibility +
 * widths).
 */

const STORAGE_PREFIX = 'weldsuite:grid-column-order:';

export function readStoredColumnOrder(gridName: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(STORAGE_PREFIX + gridName) ?? 'null');
    return Array.isArray(parsed) && parsed.every((id) => typeof id === 'string') ? parsed : null;
  } catch {
    // Storage can be blocked or hold something unparseable; the default order then.
    return null;
  }
}

export function writeStoredColumnOrder(gridName: string, order: string[]): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_PREFIX + gridName, JSON.stringify(order));
  } catch {
    // Best-effort: a blocked or full storage only means the order is not remembered.
  }
}

/**
 * `columns` in the user's `order`. A column the order does not know (a custom
 * field made since) stays behind the column it follows in `columns`.
 */
export function applyColumnOrder<T extends { id: string }>(columns: T[], order: string[] | null): T[] {
  if (!order) return columns;
  const position = new Map(order.map((id, index) => [id, index]));
  const result = columns
    .filter((column) => position.has(column.id))
    .sort((a, b) => position.get(a.id)! - position.get(b.id)!);
  columns.forEach((column, index) => {
    if (position.has(column.id)) return;
    const previous = columns[index - 1];
    result.splice(previous ? result.indexOf(previous) + 1 : 0, 0, column);
  });
  return result;
}
