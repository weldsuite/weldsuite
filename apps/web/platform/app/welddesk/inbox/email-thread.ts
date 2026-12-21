import type { DeskConversation, DeskMessage } from '@/hooks/queries/use-desk-queries';

/** What the reply box of an email conversation sends: a reply, a reply to everyone on the email, or a forward. */
export type EmailComposeMode = 'reply' | 'replyAll' | 'forward';

const key = (email: string) => email.trim().toLowerCase();

/** The customer's latest email, and the newest email of either side (what Forward sends on). */
export function latestEmails(messages: DeskMessage[]) {
  const emails = messages.filter((m) => m.kind === 'message' && !m.pending && (m.authorType === 'visitor' || m.authorType === 'agent'));
  return {
    fromCustomer: emails.findLast((m) => m.authorType === 'visitor'),
    newest: emails.at(-1),
  };
}

/**
 * Reply all's Cc: everyone else the customer's latest email went to, without
 * the customer and the support address it reached (a reply goes out from it).
 */
export function replyAllCc(messages: DeskMessage[], conversation: DeskConversation): string[] {
  const meta = latestEmails(messages).fromCustomer?.metadata ?? {};
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  const skip = new Set(
    [conversation.email, typeof meta.helpdeskAddress === 'string' ? meta.helpdeskAddress : null, meta.emailFrom as string | undefined]
      .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
      .map(key),
  );
  const cc: string[] = [];
  for (const address of [...list(meta.emailTo), ...list(meta.emailCc)]) {
    const trimmed = address.trim();
    if (!trimmed || skip.has(key(trimmed))) continue;
    skip.add(key(trimmed));
    cc.push(trimmed);
  }
  return cc;
}
