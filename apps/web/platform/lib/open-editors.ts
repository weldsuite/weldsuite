import { useSyncExternalStore } from 'react';

/**
 * The editors open on screen (a spreadsheet, a deck, a board), by item id, so
 * a chat beside one can point at a place in it and change it as the person
 * does. An editor registers its controller while it is mounted; opened twice
 * (its own page and the panel beside a chat), the last one answers.
 */
export interface OpenEditors<C> {
  /** Registers an open editor; the returned function takes it out again. */
  add: (id: string, controller: C) => () => void;
  get: (id: string) => C | undefined;
  subscribe: (fn: () => void) => () => void;
}

export function createOpenEditors<C>(): OpenEditors<C> {
  const open = new Map<string, C[]>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const fn of listeners) fn();
  };
  return {
    add: (id, controller) => {
      open.set(id, [...(open.get(id) ?? []), controller]);
      changed();
      return () => {
        const rest = (open.get(id) ?? []).filter((c) => c !== controller);
        if (rest.length > 0) open.set(id, rest);
        else open.delete(id);
        changed();
      };
    },
    get: (id) => open.get(id)?.at(-1),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** The open editor of an item, re-rendering when it opens or closes. */
export function useOpenEditor<C>(editors: OpenEditors<C>, id: string | null | undefined): C | undefined {
  return useSyncExternalStore(
    editors.subscribe,
    () => (id ? editors.get(id) : undefined),
    () => undefined,
  );
}
