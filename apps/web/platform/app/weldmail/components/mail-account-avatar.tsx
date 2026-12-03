import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import { mailAccountName, type MailAccountIdentity } from '../lib/account-display';

/**
 * A mail account's avatar, the same wherever the account shows: the account
 * switcher, the From row and its picker, and the reply box. It is drawn the way
 * the list and the thread draw the account's own mail: the picture of the
 * workspace member whose address it is (a personal mailbox), else the initials
 * of the account's name on a colour picked from that name.
 *
 * Size it with `className` (`size-5 text-[10px]`, ...); the initials take the
 * font size set there. Hidden from screen readers: the account's name is
 * always written next to it (or, beside the reply box, implied), and the
 * initials would only be read out in front of it.
 */
export function MailAccountAvatar({
  account,
  className,
}: Readonly<{ account: MailAccountIdentity; className?: string }>) {
  const name = mailAccountName(account);
  return (
    <MemberAvatar
      email={account.email}
      name={name}
      className={className}
      fallbackClassName="font-semibold text-white"
      fallbackStyle={{ backgroundColor: getAvatarColor(name) }}
      aria-hidden
    />
  );
}
