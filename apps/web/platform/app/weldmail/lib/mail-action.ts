/**
 * Reply, Reply all and Forward chosen outside the opened mail (the list's
 * right-click menu). The mail may still have to load, so the choice waits until
 * the message is on screen instead of being sent to nobody.
 */
export type MailAction = 'reply' | 'replyAll' | 'forward' | 'forwardAttachment';

export const MAIL_ACTION_EVENT = 'mail:action';

/** A mail that takes longer than this to open no longer springs a reply on the reader. */
const PENDING_TTL_MS = 30_000;

let pending: { action: MailAction; messageId: string; at: number } | null = null;

/** Asks the mail with this message to start the action, now or once it is shown. */
export function requestMailAction(action: MailAction, messageId: string): void {
  pending = { action, messageId, at: Date.now() };
  window.dispatchEvent(new Event(MAIL_ACTION_EVENT));
}

/** The action waiting for one of these messages, handed out once. */
export function takeMailAction(messageIds: readonly string[]): MailAction | null {
  if (!pending) return null;
  const { action, messageId, at } = pending;
  if (Date.now() - at > PENDING_TTL_MS) {
    pending = null;
    return null;
  }
  if (!messageIds.includes(messageId)) return null;
  pending = null;
  return action;
}
