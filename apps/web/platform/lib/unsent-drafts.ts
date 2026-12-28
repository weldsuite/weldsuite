/**
 * Text typed next to a record (a task's chat, a new subtask) and not sent yet,
 * kept while the person looks at another record. In memory only: it is never
 * stored or sent, and a reload clears it.
 */
const drafts = new Map<string, unknown>();

/** Keeps `draft` under `key`; `null` forgets it. */
export function keepDraft<T>(key: string, draft: T | null): void {
  if (draft === null) drafts.delete(key);
  else drafts.set(key, draft);
}

/** What was kept under `key`. The key names one kind of draft, so its type is the caller's. */
export function readDraft<T>(key: string): T | null {
  return (drafts.get(key) as T | undefined) ?? null;
}
