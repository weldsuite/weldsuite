/** Unsent text of one kind, per record. */
export interface DraftStore<T> {
  /** Keeps `draft` under `key`; `null` forgets it. */
  keep: (key: string, draft: T | null) => void;
  /** What was kept under `key`. */
  read: (key: string) => T | null;
}

/**
 * Text typed next to a record (a task's chat, a new subtask) and not sent yet,
 * kept while the person looks at another record. In memory only: it is never
 * stored or sent, and a reload clears it. One store per kind of draft, so text
 * from one field can never be read as another's.
 */
export function createDraftStore<T>(): DraftStore<T> {
  const drafts = new Map<string, T>();
  return {
    keep: (key, draft) => {
      if (draft === null) drafts.delete(key);
      else drafts.set(key, draft);
    },
    read: (key) => drafts.get(key) ?? null,
  };
}

/** The title typed for a new subtask, per parent task. */
export const subtaskDrafts = createDraftStore<string>();
