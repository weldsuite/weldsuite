import type { ScopeOption } from '@/components/layout/sidebar-scope-switcher';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import { cn } from '@/lib/utils';
import { mailAccountName, type MailAccountIdentity } from '../lib/account-display';

/**
 * A mail account's avatar, the same wherever the account shows: the account
 * switcher, the From row and its picker, and the reply box. It is drawn the way
 * the list and the thread draw the account's own mail: the picture of the
 * workspace member whose address it is (a personal mailbox), else the first
 * letter of the account's name on a colour picked from that name.
 *
 * Size it with `className` (`size-5 text-[10px]`, ...); the letter takes the
 * font size set there. Hidden from screen readers: the account's name is
 * always written next to it (or, beside the reply box, implied), and the
 * letter would only be read out in front of it.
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
      maxInitials={1}
      className={className}
      fallbackClassName="font-semibold text-white"
      fallbackStyle={{ backgroundColor: getAvatarColor(name) }}
      aria-hidden
    />
  );
}

/** An account's avatar and name, as the compose From row shows it. */
export function MailAccountLabel({ account }: Readonly<{ account: MailAccountIdentity }>) {
  return (
    <span className="flex items-center gap-1.5 min-w-0">
      <MailAccountAvatar account={account} className="size-4 flex-shrink-0 text-[9px]" />
      <span className="text-sm font-medium text-foreground truncate">{mailAccountName(account)}</span>
    </span>
  );
}

/** One account in the From picker: avatar, name and, under a display name, the address (as the account switcher's menu). */
export function MailAccountOption({ account }: Readonly<{ account: MailAccountIdentity }>) {
  const name = mailAccountName(account);
  const showAddress = name !== account.email;
  return (
    <span className="flex items-center gap-2 min-w-0">
      <MailAccountAvatar
        account={account}
        className={cn('flex-shrink-0', showAddress ? 'size-7 text-xs' : 'size-5 text-[10px]')}
      />
      <span className="flex flex-col min-w-0">
        <span className="text-sm truncate">{name}</span>
        {showAddress && <span className="text-xs text-muted-foreground truncate">{account.email}</span>}
      </span>
    </span>
  );
}

/**
 * The avatar beside the reply box: the mailbox the reply goes out from, as the
 * account switcher and the thread show it (a shared mailbox is not the person
 * typing). An empty square of the same size while the accounts load, so the
 * box does not shift.
 */
export function ReplyAccountAvatar({ account }: Readonly<{ account?: MailAccountIdentity }>) {
  if (!account) return <span className="size-[28px] flex-shrink-0" aria-hidden="true" />;
  return (
    <MailAccountAvatar account={account} className="size-[28px] flex-shrink-0 rounded-[calc(32%+1px)] text-sm" />
  );
}

/** An account as an option of the sidebar's account switcher: its name, its address under a display name, its avatar. */
export function mailAccountScopeOption(
  account: MailAccountIdentity & { id: string },
): Pick<ScopeOption, 'id' | 'name' | 'description' | 'avatar'> {
  const name = mailAccountName(account);
  return {
    id: account.id,
    name,
    description: name === account.email ? undefined : account.email,
    avatar: (className: string) => <MailAccountAvatar account={account} className={className} />,
  };
}
