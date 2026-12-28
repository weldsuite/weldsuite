/** `2026-12-22` for the calendar day a date falls on here, not in UTC. */
export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The midnights that split due dates into overdue, today, this week and later. */
export interface DueDateBounds {
  startOfToday: Date;
  startOfTomorrow: Date;
  /**
   * The Monday that ends "this week", which runs from tomorrow up to it. On a
   * Sunday that is the Monday after next, so the week is never empty.
   */
  startOfNextWeek: Date;
}

/**
 * The same split as the server's due date filter
 * (`rust/crates/flow-domain/src/day_bounds.rs`), so a group and the filter with
 * the same name hold the same tasks.
 */
export function dueDateBounds(now: Date = new Date()): DueDateBounds {
  const midnight = (offsetDays: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
  const startOfTomorrow = midnight(1);
  const untilMonday = (1 - startOfTomorrow.getDay() + 7) % 7 || 7;
  return {
    startOfToday: midnight(0),
    startOfTomorrow,
    startOfNextWeek: midnight(1 + untilMonday),
  };
}

/** A task whose due date has passed while it is still open: its date is red in every list and in its panel. */
export function isOverdue(task: { dueDate?: Date | null; status: string }, now: Date = new Date()): boolean {
  if (!task.dueDate || task.status === 'done' || task.status === 'cancelled') return false;
  return task.dueDate < dueDateBounds(now).startOfToday;
}
