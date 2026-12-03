/**
 * The compose "From" row: the sending mailbox, and with more than one mailbox
 * or groups to send as, a picker of both (ADR MAIL-017). Picking a group sets
 * the draft's `fromAddress`; the server checks membership again on send.
 */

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
import { sendAsIdentity } from '../lib/account-display';
import { MailAccountLabel, MailAccountOption } from './mail-account-avatar';

type MailAccountRow = NonNullable<ReturnType<typeof useMailAccounts>['data']>['data'][number];

// The From picker's option values: a mailbox or a group it may send as.
const FROM_ACCOUNT = 'acc:';
const FROM_GROUP = 'grp:';

type SendAsGroupOption = NonNullable<ReturnType<typeof useMailGroups>['data']>['data'][number];

/** The picker's value: the group being sent as, else the mailbox. */
function fromPickerValue(account: MailAccountRow | undefined, sendingAs: SendAsGroupOption | undefined): string {
  if (sendingAs) return `${FROM_GROUP}${sendingAs.id}`;
  if (account) return `${FROM_ACCOUNT}${account.id}`;
  return '';
}

/** What the closed picker shows: the group being sent as, else the mailbox, else a prompt. */
function FromPickerLabel({
  account,
  sendingAs,
  placeholder,
}: Readonly<{ account?: MailAccountRow; sendingAs?: SendAsGroupOption; placeholder: string }>) {
  if (sendingAs) return <MailAccountLabel account={sendAsIdentity(sendingAs)} />;
  if (account) return <MailAccountLabel account={account} />;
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
  account?: MailAccountRow;
  accounts: MailAccountRow[];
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
              <MailAccountOption account={option} />
            </SelectItem>
          ))}
          {groups.length > 0 && (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>{t.mail.floatingCompose.sendAsGroupHeading}</SelectLabel>
                {groups.map((group) => (
                  <SelectItem key={group.id} value={`${FROM_GROUP}${group.id}`} data-testid={`${testId}-group-${group.id}`}>
                    <MailAccountOption account={sendAsIdentity(group)} />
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
          <MailAccountLabel account={account} />
        </div>
      )}
    </div>
  );
}
