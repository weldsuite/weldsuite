import type { CallStatus } from '@/contexts/weldchat-call-context';

/** The parts of the WeldChat call a conversation page looks at. */
export interface ConversationCall {
  status: CallStatus;
  channelId: string | null;
  isFullscreen: boolean;
  isPiP: boolean;
}

/**
 * Whether a conversation shows its call in place of the chat. A call that has
 * ended no longer does: the chat comes back at once and fades in
 * (`isReturningFromCall`), with no "call ended" screen in between.
 */
export function isInlineCall(call: ConversationCall, channelId: string | null | undefined): boolean {
  return (
    !!channelId &&
    call.status !== 'idle' &&
    call.status !== 'ended' &&
    call.channelId === channelId &&
    !call.isFullscreen &&
    !call.isPiP
  );
}

/**
 * The channel id of the conversation the WeldChat layout shows, to compare
 * with the call's. A channel's address holds its id, but a 1:1 DM's holds the
 * other person's, so on DM pages it is the id the page reports (null until
 * the DM has loaded).
 */
export function openConversationChannelId(location: {
  currentChannelId: string;
  activeChannelId: string | null;
  isDmPage: boolean;
}): string | null {
  if (location.isDmPage) return location.activeChannelId;
  return location.currentChannelId || null;
}

/** The moment after this conversation's call ended, while its chat fades back in. */
export function isReturningFromCall(call: ConversationCall, channelId: string | null | undefined): boolean {
  return !!channelId && call.status === 'ended' && call.channelId === channelId;
}

/** Fades the chat back in where the call was: slowly, easing in and out. */
export const RETURN_FROM_CALL_CLASS = 'animate-in fade-in duration-[950ms] ease-in-out motion-reduce:animate-none';
