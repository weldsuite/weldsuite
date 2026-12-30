import type { ReactNode } from 'react';

/**
 * Keeps the `LeadIsland` over the bottom of a screen's list. The screen must be
 * `relative` and leave room under its content (`pb-72`), so no row stays hidden.
 */
export function AssistantDock({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center *:pointer-events-auto">{children}</div>;
}
