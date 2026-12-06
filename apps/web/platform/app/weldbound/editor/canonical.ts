/**
 * Key-order independent JSON: objects are written with sorted keys, so two
 * values that differ only in key order (the server stores a document as JSONB
 * and returns it with its own key order) compare as equal.
 */

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort((a, b) => a.localeCompare(b))) sorted[key] = sortKeys(source[key]);
    return sorted;
  }
  return value;
}
