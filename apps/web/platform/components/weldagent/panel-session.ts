import { atom } from 'jotai';
import { createChatStore } from '@/hooks/queries/use-ai-chat';

/**
 * What the WeldAgent side panel remembers while it is unmounted: the agent
 * picked in its header and the chat's name. The panel unmounts on close (Esc,
 * Ctrl+J) and remounts when the page moves to another module, so the state
 * lives in a module-level atom for the rest of the browser session.
 */
export interface PanelSession {
  /** The workspace agent chosen in the header; '' is the general WeldAgent. */
  agentId: string;
  /**
   * A name the user gave the chat in the header; '' shows the automatic one
   * (its first message, or "Untitled chat"). Cleared with a new chat.
   */
  title: string;
}

export const EMPTY_PANEL_SESSION: PanelSession = { agentId: '', title: '' };

export const panelSessionAtom = atom<PanelSession>(EMPTY_PANEL_SESSION);

/**
 * The panel's conversation, kept outside the panel for the same reason: a
 * reply keeps streaming in while the panel is closed or moving to another
 * module's page, and the panel shows the chat as it stands when it mounts.
 */
export const panelChat = createChatStore();
