import { useSyncExternalStore } from 'react';

/** What the person did with a change an agent made. */
export type ChangeState = 'kept' | 'undone';

const KEY = 'weldagent:changes';
/** Changes remembered; the oldest go first. */
const MAX = 200;

const listeners = new Set<() => void>();
let states: ReadonlyMap<string, ChangeState> | null = null;

function read(): ReadonlyMap<string, ChangeState> {
  if (states) return states;
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    states = new Map(Array.isArray(raw) ? (raw as [string, ChangeState][]) : []);
  } catch {
    states = new Map();
  }
  return states;
}

/** Remembers in this browser what became of a change; null: it is in the sheet again, undecided. */
export function setChangeState(changeId: string, state: ChangeState | null): void {
  const next = new Map(read());
  next.delete(changeId);
  if (state) next.set(changeId, state);
  states = new Map([...next].slice(-MAX));
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...states]));
  } catch {
    // Storage is full or off: it is still remembered until the page is left.
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useChangeState(changeId: string): ChangeState | null {
  return useSyncExternalStore(
    subscribe,
    () => read().get(changeId) ?? null,
    () => null,
  );
}
