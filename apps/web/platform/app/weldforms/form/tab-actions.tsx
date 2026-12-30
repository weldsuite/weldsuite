import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The right side of the builder's tabs row; the shell provides it. */
export const TabActionsSlot = createContext<HTMLElement | null>(null);

/** Puts the open tab's own controls in the tabs row, so the tab needs no toolbar of its own. */
export function TabActions({ children }: Readonly<{ children: ReactNode }>) {
  const slot = useContext(TabActionsSlot);
  return slot ? createPortal(children, slot) : null;
}
