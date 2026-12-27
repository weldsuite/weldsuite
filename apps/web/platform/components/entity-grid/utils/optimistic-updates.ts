import { hashKey } from '@tanstack/react-query';

/** An edit the server accepted, still shown on top of the row. */
export interface SavedUpdate {
  entityId: string;
  /** The fields that were saved. */
  patch: Record<string, unknown>;
  /** The row's own values of those fields when the edit was made. */
  base: Record<string, unknown>;
}

const sameValue = (a: unknown, b: unknown) => a === b || hashKey([a]) === hashKey([b]);

/** The values `entity` has for the fields in `patch`. */
export function pickFields(entity: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const source = entity as Record<string, unknown>;
  return Object.fromEntries(Object.keys(patch).map((field) => [field, source[field]]));
}

/**
 * The fields of a saved edit the row's own data has caught up with: it holds
 * the saved value, or moved on to a newer one. Those no longer need the edit
 * on top of them, which would hide every later change to the record.
 */
export function caughtUpFields(update: SavedUpdate, entity: unknown): string[] {
  const row = entity as Record<string, unknown>;
  return Object.keys(update.patch).filter(
    (field) => sameValue(row[field], update.patch[field]) || !sameValue(row[field], update.base[field]),
  );
}

/** `updates` without `fields` of the row, except those a newer edit has set since. */
export function dropFields<TEntity>(
  updates: Record<string, Partial<TEntity>>,
  entityId: string,
  patch: Record<string, unknown>,
  fields: string[],
): Record<string, Partial<TEntity>> {
  const row = updates[entityId] as Record<string, unknown> | undefined;
  if (!row) return updates;
  const dropped = new Set(fields.filter((field) => field in row && row[field] === patch[field]));
  if (dropped.size === 0) return updates;
  const next = { ...updates };
  const left = Object.fromEntries(Object.entries(row).filter(([field]) => !dropped.has(field)));
  if (Object.keys(left).length === 0) delete next[entityId];
  else next[entityId] = left as Partial<TEntity>;
  return next;
}
