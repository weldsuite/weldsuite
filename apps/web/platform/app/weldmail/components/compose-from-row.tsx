/**
 * The compose "From" row: the sending mailbox, and with more than one mailbox
 * or groups to send as, a picker of both (ADR MAIL-017). Picking a group sets
 * the draft's `fromAddress`; the server checks membership again on send.
 */

import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useMailAccounts } from '@/hooks/queries/use-mail-queries';
import { useMailGroups } from '@/hooks/queries/use-mail-group-queries';
import { resolveSendAsGroup, sendAsGroupsFor } from '@/app/weldmail/lib/send-as';
import { useI18n } from '@/lib/i18n/provider';

type MailAccountOption = NonNullable<ReturnType<typeof useMailAccounts>['data']>['data'][number];

function accountDisplayName(account: MailAccountOption): string {
  return account.displayName || account.name || account.email;
}

/** A sender's avatar and name, as the From row shows it (a mailbox, or a group it sends as). */
function FromNameLabel({ name }: Readonly<{ name: string }>) {
  return (
    <span className="flex items-center gap-1.5 min-w-0">
      <Avatar className="h-4 w-4 flex-shrink-0">
        <AvatarFallback className="text-[9px] font-medium bg-gray-200 dark:bg-accent text-gray-600 dark:text-muted-foreground">
          {name.charAt(0).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <span className="text-sm font-medium text-foreground truncate">{name}</span>
    </span>
  );
}

/** An account's avatar and name, as the From row shows it. */
function FromAccountLabel({ account }: Readonly<{ account: MailAccountOption }>) {
  return <FromNameLabel name={accountDisplayName(account)} />;
}

// The From picker's option values: a mailbox or a group it may send as.
const FROM_ACCOUNT = 'acc:';
const FROM_GROUP = 'grp:';

type SendAsGroupOption = NonNullable<ReturnType<typeof useMailGroups>['data']>['data'][number];

/** The picker's value: the group being sent as, else the mailbox. */
function fromPickerValue(account: MailAccountOption | undefined, sendingAs: SendAsGroupOption | undefined): string {
  if (sendingAs) return `${FROM_GROUP}${sendingAs.id}`;
  if (account) return `${FROM_ACCOUNT}${account.id}`;
  return '';
}

/** What the closed picker shows: the group being sent as, else the mailbox, else a prompt. */
function FromPickerLabel({
  account,
  sendingAs,
  placeholder,
}: Readonly<{ account?: MailAccountOption; sendingAs?: SendAsGroupOption; placeholder: string }>) {
  if (sendingAs) return <FromNameLabel name={sendingAs.name || sendingAs.email} />;
  if (account) return <FromAccountLabel account={account} />;
  return <SelectValue placeholder={placeholder} />;
}

/**
 * The From picker: the mailboxes to send from (`accounts`), then the groups the
 * current mailbox may send as. Picking a group sets `fromAddress`; picking the
 * current mailbox again clears it.
 */
function ComposeFromPicker({
  accountId,
  account,
  accounts,
  groups,
  sendingAs,
  label,
  labelClassName,
  onAccountChange,
  onFromAddressChange,
  testId,
}: Readonly<{
  accountId?: string;
  account?: MailAccountOption;
  accounts: MailAccountOption[];
  groups: SendAsGroupOption[];
  sendingAs?: SendAsGroupOption;
  label: string;
  labelClassName: string;
  onAccountChange?: (accountId: string) => void;
  onFromAddressChange?: (fromAddress: string | null) => void;
  testId: string;
}>) {
  const { t } = useI18n();
  const handleChange = (value: string) => {
    if (value.startsWith(FROM_GROUP)) {
      const group = groups.find((g) => g.id === value.slice(FROM_GROUP.length));
      if (group) onFromAddressChange?.(group.email);
      return;
    }
    const nextAccountId = value.slice(FROM_ACCOUNT.length);
    if (nextAccountId === accountId) onFromAddressChange?.(null);
    else onAccountChange?.(nextAccountId);
  };
  return (
    <div className="flex items-center min-h-9">
      <span className={labelClassName}>{label}</span>
      <Select value={fromPickerValue(account, sendingAs)} onValueChange={handleChange}>
        <SelectTrigger
          size="sm"
          aria-label={label}
          title={sendingAs?.email ?? account?.email}
          className="data-[size=sm]:h-7 w-auto max-w-full min-w-0 gap-1.5 border-0 bg-transparent px-1.5 -ml-1.5 shadow-none hover:bg-muted focus-visible:ring-0 dark:bg-transparent dark:hover:bg-muted"
          data-testid={testId}
        >
          <FromPickerLabel
            account={account}
            sendingAs={sendingAs}
            placeholder={t.mail.floatingCompose.selectFromAccount}
          />
        </SelectTrigger>
        <SelectContent align="start">
          {accounts.map((option) => (
            <SelectItem key={option.id} value={`${FROM_ACCOUNT}${option.id}`}>
              <span className="flex flex-col min-w-0">
                <span className="text-sm truncate">{accountDisplayName(option)}</span>
                {accountDisplayName(option) !== option.email && (
                  <span className="text-xs text-muted-foreground truncate">{option.email}</span>
                )}
              </span>
            </SelectItem>
          ))}
          {groups.length > 0 && (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>{t.mail.floatingCompose.sendAsGroupHeading}</SelectLabel>
                {groups.map((group) => (
                  <SelectItem key={group.id} value={`${FROM_GROUP}${group.id}`} data-testid={`${testId}-group-${group.id}`}>
                    <span className="flex flex-col min-w-0">
                      <span className="text-sm truncate">{group.name}</span>
                      <span className="text-xs text-muted-foreground truncate">{group.email}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * "From" row: the sending account's avatar and name. With `onAccountChange` and
 * more than one account it is a picker of the account to send from. With
 * `onFromAddressChange` the picker also lists the groups the account may send as
 * (active, send-as on, the account a member), and choosing one sets `fromAddress`.
 */
export function ComposeFromRow({
  accountId,
  label,
  labelClassName,
  onAccountChange,
  fromAddress,
  onFromAddressChange,
  testId,
}: Readonly<{
  accountId?: string;
  label: string;
  /** The label column, as the other compose rows have it. */
  labelClassName: string;
  onAccountChange?: (accountId: string) => void;
  fromAddress?: string | null;
  onFromAddressChange?: (fromAddress: string | null) => void;
  testId: string;
}>) {
  const { data: accountsData } = useMailAccounts();
  const { data: groupsData } = useMailGroups(Boolean(onFromAddressChange));
  const accounts = accountsData?.data ?? [];
  const account = accounts.find((a) => a.id === accountId);
  const groups = onFromAddressChange ? sendAsGroupsFor(groupsData?.data, accountId) : [];

  const canPickAccount = Boolean(onAccountChange) && accounts.length > 1;
  if (canPickAccount || groups.length > 0) {
    // With only groups to choose, the current mailbox is the one mailbox listed.
    const pickable = canPickAccount ? accounts : accounts.filter((a) => a.id === accountId);
    return (
      <ComposeFromPicker
        accountId={accountId}
        account={account}
        accounts={pickable}
        groups={groups}
        sendingAs={resolveSendAsGroup(groupsData?.data, accountId, fromAddress)}
        label={label}
        labelClassName={labelClassName}
        onAccountChange={onAccountChange}
        onFromAddressChange={onFromAddressChange}
        testId={testId}
      />
    );
  }

  return (
    <div className="flex items-center min-h-9">
      <span className={labelClassName}>{label}</span>
      {account && (
        <div className="flex items-center min-w-0" title={account.email}>
          <FromAccountLabel account={account} />
        </div>
      )}
    </div>
  );
}
