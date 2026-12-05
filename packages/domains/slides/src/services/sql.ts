/**
 * Raw SQL helpers. WeldSlides' tables are defined by the SeaORM entities in
 * `rust/crates/schema/src/tenant/presentation*.rs` (ADR DATA-019) and have no
 * Drizzle mirror (the Drizzle schema is frozen), so the services here write
 * parameterised SQL through drizzle's `sql` template on the tenant handle the
 * room is given.
 */

/** The rows of a raw statement, whichever driver ran it (node-postgres and pglite answer `{ rows }`, postgres-js an array). */
export function rowsOf<T>(result: unknown): T[] {
  return (result as { rows?: T[] }).rows ?? (result as T[]);
}

/**
 * A timestamp column's value as a Date. Drivers hand `timestamp` (without
 * time zone, which holds UTC here) and `timestamptz` back as a Date or as
 * text; text without a zone is read as UTC.
 */
export function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  const text = String(value);
  const zoned = /(Z|[+-]\d{2}(:?\d{2})?)$/.test(text) ? text : `${text.replace(' ', 'T')}Z`;
  return new Date(zoned);
}

export function toDateOrNull(value: unknown): Date | null {
  return value === null || value === undefined ? null : toDate(value);
}
