import { useState, type Dispatch, type SetStateAction } from 'react';

/**
 * Items of `prev` that `incoming` does not have yet and that must survive a
 * refresh (a note created here whose list refetch has not landed).
 */
export function mergeIncoming<T extends { id: string }>(
  prev: readonly T[],
  incoming: readonly T[],
  keepLocal: (item: T) => boolean,
): T[] {
  const known = new Set(incoming.map((item) => item.id));
  const local = prev.filter((item) => !known.has(item.id) && keepLocal(item));
  return [...local, ...incoming];
}

/**
 * Local state seeded from a list that keeps following it: when `incoming`
 * changes (the query refetched, or the cache restored after the first
 * render), the state is replaced by it, so a view mounted before the data
 * arrived does not stay empty. Local edits made with the setter show at once
 * and are replaced by the next refresh.
 */
export function useSyncedList<T extends { id: string }>(
  incoming: readonly T[],
  keepLocal: (item: T) => boolean = () => false,
): [T[], Dispatch<SetStateAction<T[]>>] {
  const [state, setState] = useState<T[]>(() => [...incoming]);
  const [seen, setSeen] = useState(incoming);
  if (seen !== incoming) {
    setSeen(incoming);
    setState((prev) => mergeIncoming(prev, incoming, keepLocal));
  }
  return [state, setState];
}
