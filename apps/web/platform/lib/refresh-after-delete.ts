import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

/** Whether a query key names `id`: as a key part, or as a value of an object part (filters). */
export function keyMentions(queryKey: QueryKey, id: string): boolean {
  return queryKey.some((part) => {
    if (part === id) return true;
    if (part && typeof part === 'object' && !Array.isArray(part)) {
      return Object.values(part as Record<string, unknown>).some((value) => value === id);
    }
    return false;
  });
}

/**
 * Refresh the lists after a record was deleted, without asking the server for
 * the record itself again.
 *
 * Invalidating a module's whole `.all` key also refetches the detail queries
 * that are still mounted while the deleted record's panel closes, and those
 * answer 404. Every query whose key names the deleted id is skipped: the ones
 * still mounted keep their last data until they unmount, the unused ones are
 * dropped from the cache.
 */
export function refreshAfterDelete(qc: QueryClient, deletedId: string, queryKeys: readonly QueryKey[]): void {
  const skip = (query: Query) => keyMentions(query.queryKey, deletedId);
  for (const queryKey of queryKeys) {
    void qc.invalidateQueries({ queryKey, predicate: (query) => !skip(query) });
  }
  qc.removeQueries({ predicate: skip, type: 'inactive' });
}
