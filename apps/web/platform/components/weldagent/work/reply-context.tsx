import { createContext, useContext } from 'react';
import type { WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';

const ReplyTimeContext = createContext<string | null>(null);
/** When the reply around it was written, for a card to tell what changed since. */
export const ReplyTimeProvider = ReplyTimeContext.Provider;
export const useReplyTime = () => useContext(ReplyTimeContext);

const ReplyWorkContext = createContext<WorkVisual | null>(null);
/** The spreadsheet a reply shows, which its links to cells point into. */
export const ReplyWorkProvider = ReplyWorkContext.Provider;
export const useReplyWork = () => useContext(ReplyWorkContext);
