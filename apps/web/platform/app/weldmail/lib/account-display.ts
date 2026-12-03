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
