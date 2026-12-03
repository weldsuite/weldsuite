/**
 * Sending as a group address, on the client.
 *
 * A group (info@…) is a workspace address that delivers into its members'
 * mailboxes. A member may also send and reply as it, when the group is active
 * and allows it; the server checks the same rules (`SEND_AS_NOT_ALLOWED`), so
 * what is decided here only decides what the From picker offers.
 */

import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import { addressToEmail } from './reply-recipients';

/** What the send-as rules read of a group. */
export type SendAsGroup = Pick<MailGroupRow, 'id' | 'name' | 'email' | 'memberAccountIds' | 'allowSendAs' | 'isActive'>;

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The groups this mailbox may send as: active, send-as on, and it is a member. */
export function sendAsGroupsFor<G extends SendAsGroup>(groups: readonly G[] | undefined, accountId: string | undefined): G[] {
  if (!groups || !accountId) return [];
  return groups.filter((g) => g.isActive && g.allowSendAs && g.memberAccountIds.includes(accountId));
}

/**
 * The group a From value stands for, when the mailbox may really send as it.
 * `undefined` for the mailbox's own address, no value, or a group it may not use.
 */
export function resolveSendAsGroup<G extends SendAsGroup>(
  groups: readonly G[] | undefined,
  accountId: string | undefined,
  fromAddress: string | null | undefined,
): G | undefined {
  if (!fromAddress) return undefined;
  return sendAsGroupsFor(groups, accountId).find((g) => same(g.email, fromAddress));
}

/**
 * The `fromAddress` to put on a send, reply, forward, draft or scheduled request:
 * the group address, or `undefined` to send as the mailbox (the server treats an
 * absent value and the mailbox's own address alike). Never a group the mailbox
 * may not send as, so a stale choice (mailbox switched, membership removed)
 * falls back to the mailbox instead of failing the send.
 */
export function fromAddressFor(
  groups: readonly SendAsGroup[] | undefined,
  accountId: string | undefined,
  accountEmail: string | undefined,
  fromAddress: string | null | undefined,
): string | undefined {
  if (!fromAddress) return undefined;
  if (accountEmail && same(accountEmail, fromAddress)) return undefined;
  return resolveSendAsGroup(groups, accountId, fromAddress)?.email;
}

/**
 * The group to preselect when answering or forwarding a message that was
 * addressed to a group the mailbox can send as: the first one found on To, then
 * Cc.
 */
export function groupToPreselect<G extends SendAsGroup>(
  groups: readonly G[] | undefined,
  accountId: string | undefined,
  recipients: ReadonlyArray<{ to?: Array<string | { email: string }>; cc?: Array<string | { email: string }> }>,
): G | undefined {
  const usable = sendAsGroupsFor(groups, accountId);
  if (usable.length === 0) return undefined;
  const lists = recipients.flatMap((r) => [r.to ?? [], r.cc ?? []]);
  for (const list of lists) {
    for (const entry of list) {
      const email = addressToEmail(entry);
      const group = usable.find((g) => same(g.email, email));
      if (group) return group;
    }
  }
  return undefined;
}
