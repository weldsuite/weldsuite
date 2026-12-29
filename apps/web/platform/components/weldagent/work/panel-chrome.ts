import type { ReactNode } from 'react';

/** What a panel beside a chat puts in the header of the editor it shows. */
export interface EditorPanelChrome {
  /** First, in place of the back chevron. */
  lead: ReactNode;
  /** Last: open on its own page, full width, close. */
  actions: ReactNode;
  /** The agent leads: cells can be asked about where they are. */
  asks?: boolean;
}
