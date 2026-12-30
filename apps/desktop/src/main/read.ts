/** Checks on values that come from a page or a file. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Text cut to `max`; null for anything else, and for nothing. */
export function shortText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.slice(0, max) : null;
}
