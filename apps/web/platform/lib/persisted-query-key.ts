/**
 * Whether a query key comes back from the persisted cache exactly as it went
 * in.
 *
 * The cache is stored as JSON, and JSON turns `undefined` in an array into
 * `null`. A restored query keeps that `null` in its key, while the hooks
 * invalidate with `undefined`, and TanStack Query's partial key match treats
 * the two as different. A list restored from the cache would then ignore every
 * invalidation (create, update, delete) until it is unmounted. Queries whose
 * key holds `undefined` in an array are therefore not persisted: they fetch
 * fresh on the next load instead.
 *
 * An `undefined` object property is harmless: JSON drops it, and a missing
 * property still matches `undefined`.
 */
export function queryKeySurvivesPersistence(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.every((item) => item !== undefined && queryKeySurvivesPersistence(item));
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).every((item) => item === undefined || queryKeySurvivesPersistence(item));
  }
  return true;
}
