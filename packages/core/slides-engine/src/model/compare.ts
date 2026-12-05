/**
 * Orders strings by UTF-16 code unit, as a bare `sort()` does. Ids and keys
 * are sorted this way so a snapshot comes out the same on every machine;
 * `localeCompare` would make the order depend on the locale.
 */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
