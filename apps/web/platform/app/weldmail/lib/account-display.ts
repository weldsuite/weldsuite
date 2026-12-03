/**
 * How a mail account presents itself: its name and the sender on its mail.
 * Every place that shows an account (the account switcher, the From row and
 * its picker, the reply box) and the account's own mail in a thread go
 * through here, so the account has one name, and one avatar colour picked
 * from that name, everywhere.
 */

/** The fields of a mail account its name and sender come from. */
export interface MailAccountIdentity {
  email: string;
  displayName?: string | null;
}

/**
 * The name a mail account goes by: the display name its mail is sent with,
 * else the address (the mail then goes out without a name). The same name the
 * account's sent mail carries, so its avatar in a thread matches the switcher.
 */
export function mailAccountName(account: MailAccountIdentity): string {
  return account.displayName?.trim() || account.email;
}

/**
 * The `from` the server stores on mail the account sends (the mail domain's
 * `send.rs`): its display name and address, or the bare address. A reply shown
 * before the server's copy arrives uses it, so it looks like that copy.
 */
export function mailAccountFrom(account: MailAccountIdentity): string | { name: string; email: string } {
  const name = account.displayName?.trim();
  return name ? { name, email: account.email } : account.email;
}

/**
 * An email group a mailbox sends as, as a sender: the server sends with the
 * group's name and address (`apply_send_as` in the mail domain's `send.rs`),
 * so it gets a name and avatar the same way an account does.
 */
export function sendAsIdentity(group: Readonly<{ email: string; name: string }>): MailAccountIdentity {
  return { email: group.email, displayName: group.name };
}

/** Who a reply or forward goes out as: the group being sent as, else the mailbox. */
export function replySender(
  account: MailAccountIdentity | undefined,
  sendingAs: Readonly<{ email: string; name: string }> | undefined,
): MailAccountIdentity | undefined {
  return sendingAs ? sendAsIdentity(sendingAs) : account;
}

/** The account with `id` among the workspace's mail accounts, if it is there (or they have loaded). */
export function findMailAccount<T extends { id: string }>(
  accounts: readonly T[] | undefined,
  id: string | undefined,
): T | undefined {
  return id ? accounts?.find((account) => account.id === id) : undefined;
}

/**
 * The sender of a reply shown before the server's copy arrives: the sending
 * account, named as that copy will be. Before the accounts load, `fallback`
 * (the address the answered mail went to), else "Me": an empty address too,
 * which would show a sender without a name.
 */
export function optimisticReplyFrom<T>(
  account: MailAccountIdentity | undefined,
  fallback: T | undefined,
): string | { name: string; email: string } | T {
  if (account) return mailAccountFrom(account);
  if (fallback) return fallback;
  return 'Me';
}

/**
 * The name an avatar's colour is picked from for a "Name <address>" sender:
 * the name, else the address. List rows and the account switcher pick it from
 * the name as well, so a sender has one colour across the list and the thread.
 */
export function senderColorKey(sender: string): string {
  const match = /^([^<]+)</.exec(sender);
  const name = match?.[1].trim();
  if (name) return name;
  const address = /<([^<>]+)>/.exec(sender)?.[1];
  return (address ?? sender).trim();
}
