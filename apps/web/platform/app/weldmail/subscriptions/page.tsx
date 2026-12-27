import { useCallback, useMemo, useState } from 'react';
import { formatDistanceToNow, type Locale } from 'date-fns';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { MemberAvatar } from '@/components/member-avatar';
import { toast } from 'sonner';
import { Loader2, MailX, RefreshCw } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import type { MailSubscription } from '@weldsuite/app-api-client';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { MailSubscriptionsSkeleton } from '../skeletons';
import { MailLoadError } from '../components/mail-load-error';
import {
  EntityList,
  EmptyStateIllustration,
  type ActiveFilter,
  type FilterConfig,
  type GroupConfig,
  type HeaderColumn,
} from '@/components/entity-list';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { interpolate, useI18n } from '@/lib/i18n/provider';
import {
  useMailAccounts,
  useMailSubscriptions,
  useScanMailSubscriptions,
  useUnsubscribeMailSubscription,
} from '@/hooks/queries/use-mail-queries';
import {
  canUnsubscribe,
  confirmDescriptionFor,
  isLinkOnly,
  notifyUnsubscribed,
  openInNewTab,
  senderLabel,
} from '../lib/unsubscribe';

const STATUS_FIELD = 'status';

/** The standard list row: one line, a divider and a hover. A row opens nothing, so it is not a button. */
const ROW_CLASS =
  'group relative flex items-center gap-4 border-b border-gray-200/70 px-4 py-3 hover:bg-gray-50 dark:border-border dark:hover:bg-secondary/50';

/**
 * The last cell holds the row's one action or its status. It spans the last
 * header column (110px) and the 40px the header keeps for a row menu, with the
 * 16px gap between them, so the columns before it line up with their headers.
 */
const ACTION_CELL_CLASS = 'relative z-[1] flex h-7 flex-shrink-0 items-center justify-end md:w-[166px]';

/** True when mail from the sender arrived after the user unsubscribed. */
function isStillSending(sub: MailSubscription): boolean {
  return (
    sub.status === 'unsubscribed' &&
    !!sub.unsubscribedAt &&
    new Date(sub.lastReceivedAt) > new Date(sub.unsubscribedAt)
  );
}

/** Whether `sub` passes every filter pill that has its value picked. */
function matchesFilters(sub: MailSubscription, filters: ActiveFilter[]): boolean {
  return filters.every((f) => f.field !== STATUS_FIELD || !f.value || sub.status === f.value);
}

function relativeTime(iso: string, locale: Locale | undefined): string {
  return formatDistanceToNow(new Date(iso), { addSuffix: true, locale });
}

function SubscriptionAction({
  sub,
  busy,
  onUnsubscribe,
}: Readonly<{
  sub: MailSubscription;
  busy: boolean;
  onUnsubscribe: (sub: MailSubscription) => void;
}>) {
  const { t } = useI18n();
  const ts = t.mail.subscriptions;
  if (sub.status === 'unsubscribed') {
    const stillSending = isStillSending(sub);
    return (
      <SoftBadge tone={stillSending ? 'danger' : 'neutral'}>
        {stillSending ? ts.stillSending : ts.unsubscribed}
      </SoftBadge>
    );
  }
  if (canUnsubscribe(sub)) {
    return (
      <Button
        variant="outline"
        size="sm"
        // h-7 holds the standard row's 53px height.
        className="h-7 px-2.5 text-xs"
        onClick={() => onUnsubscribe(sub)}
        disabled={busy}
      >
        {busy && <Loader2 className="animate-spin" />}
        {ts.unsubscribe}
      </Button>
    );
  }
  return <span className="truncate text-xs text-muted-foreground">{ts.noUnsubscribeOption}</span>;
}

/** The sender on one line: avatar, name, and the address after a name. */
function SenderCell({ sub, lastReceived }: Readonly<{ sub: MailSubscription; lastReceived: string }>) {
  const { t, plural } = useI18n();
  const ts = t.mail.subscriptions;
  const sender = senderLabel(sub);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <MemberAvatar
        name={sender}
        email={sub.senderEmail}
        maxInitials={1}
        className="h-6 w-6 flex-shrink-0"
        fallbackClassName="bg-muted text-[10px] font-semibold uppercase text-muted-foreground"
      />
      <div className="min-w-0">
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-medium text-gray-900 dark:text-foreground">{sender}</span>
          {sub.senderName && (
            // Gives way first: the name is cut only once the address is gone.
            <span className="hidden min-w-0 shrink-[999] truncate text-sm text-muted-foreground sm:inline">
              {sub.senderEmail}
            </span>
          )}
        </p>
        {/* Phones have no column header and hide the count and date columns; show them here instead. */}
        <p className="truncate text-xs text-muted-foreground md:hidden">
          {plural(sub.messageCount, { one: ts.emailCountOne, other: ts.emailCount })}
          {' · '}
          {interpolate(ts.lastReceived, { time: lastReceived })}
        </p>
      </div>
    </div>
  );
}

function SubscriptionRow({
  sub,
  dateLocale,
  busy,
  onUnsubscribe,
}: Readonly<{
  sub: MailSubscription;
  dateLocale: Locale | undefined;
  busy: boolean;
  onUnsubscribe: (sub: MailSubscription) => void;
}>) {
  const lastReceived = relativeTime(sub.lastReceivedAt, dateLocale);
  return (
    <div className={ROW_CLASS} data-testid="subscription-row">
      <SenderCell sub={sub} lastReceived={lastReceived} />
      <div className="hidden min-w-0 flex-1 lg:block">
        <span className="block truncate text-sm text-gray-600 dark:text-muted-foreground">{sub.lastSubject ?? '—'}</span>
      </div>
      <div className="hidden w-[70px] md:block">
        <span className="text-sm tabular-nums text-gray-600 dark:text-muted-foreground">{sub.messageCount}</span>
      </div>
      <div className="hidden w-[130px] md:block">
        <span className="block truncate text-sm text-gray-600 dark:text-muted-foreground">{lastReceived}</span>
      </div>
      <div className={ACTION_CELL_CLASS}>
        <SubscriptionAction sub={sub} busy={busy} onUnsubscribe={onUnsubscribe} />
      </div>
    </div>
  );
}

/** A newsletter coming out of its envelope, for the empty list. */
function SubscriptionsIllustration() {
  return (
    <EmptyStateIllustration>
      <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="32" y="20" width="56" height="58" rx="5" className="fill-white stroke-gray-200 dark:fill-white/[0.03] dark:stroke-white/15" strokeWidth="1" />
        <rect x="40" y="29" width="24" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-white/20" opacity="0.7" />
        <rect x="40" y="37" width="40" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/15" />
        <rect x="40" y="44" width="32" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/15" />
        <path
          d="M20 56 L60 80 L100 56 V94 a6 6 0 0 1 -6 6 H26 a6 6 0 0 1 -6 -6 Z"
          className="fill-background stroke-gray-200 dark:stroke-white/15"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <path d="M22 97 L47 73 M98 97 L73 73" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" strokeLinecap="round" />
      </svg>
    </EmptyStateIllustration>
  );
}

function ScanButton({ scanning, onScan }: Readonly<{ scanning: boolean; onScan: () => void }>) {
  const { t } = useI18n();
  const ts = t.mail.subscriptions;
  return (
    <Button variant="outline" size="sm" className="h-8" onClick={onScan} disabled={scanning}>
      {scanning ? <Loader2 className="animate-spin" /> : <RefreshCw />}
      {scanning ? ts.scanning : ts.scan}
    </Button>
  );
}

function MailboxSelect({
  accounts,
  value,
  onChange,
}: Readonly<{
  accounts: ReadonlyArray<{ id: string; email: string }>;
  value: string;
  onChange: (id: string) => void;
}>) {
  const { t } = useI18n();
  if (accounts.length < 2) return null;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className="h-8 w-56" aria-label={t.mail.subscriptions.account}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {accounts.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.email}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function UnsubscribeConfirmDialog({
  pending,
  onCancel,
  onConfirm,
}: Readonly<{
  pending: MailSubscription | null;
  onCancel: () => void;
  onConfirm: (sub: MailSubscription) => void;
}>) {
  const { t } = useI18n();
  const ts = t.mail.subscriptions;
  return (
    <ConfirmDialog
      open={!!pending}
      onOpenChange={(open) => !open && onCancel()}
      title={pending ? interpolate(ts.confirmTitle, { sender: senderLabel(pending) }) : ''}
      description={pending ? confirmDescriptionFor(ts, pending) : ''}
      confirmLabel={ts.unsubscribe}
      cancelLabel={t.common.actions.cancel}
      variant="destructive"
      onConfirm={() => (pending ? onConfirm(pending) : undefined)}
    />
  );
}

/**
 * WeldMail → Subscriptions: the newsletters and mailing lists sending to a
 * mailbox. The standard list: Filter, the mailbox, search and "Scan mailbox"
 * in the toolbar, a column header, and one row per sender, grouped into the
 * ones still subscribed and the ones unsubscribed from.
 */
export default function SubscriptionsPage() {
  const { t } = useI18n();
  const { dateFnsLocale: dateLocale } = useDateLocale();
  const ts = t.mail.subscriptions;

  useBreadcrumbs([
    { label: t.mail.inboxPage.mailBreadcrumb, href: '/weldmail' },
    { label: ts.title },
  ]);

  const {
    data: accountsData,
    isLoading: accountsLoading,
    isError: accountsFailed,
    refetch: refetchAccounts,
  } = useMailAccounts();
  const accounts = accountsData?.data ?? [];
  const [selectedAccountId, setSelectedAccountId] = useState<string>();
  const accountId = selectedAccountId ?? (accounts.find((a) => a.isDefault) ?? accounts[0])?.id;

  const [pending, setPending] = useState<MailSubscription | null>(null);

  const { data, isLoading } = useMailSubscriptions(accountId);
  const scan = useScanMailSubscriptions();
  const unsubscribe = useUnsubscribeMailSubscription();

  const subscriptions = useMemo(() => data?.data ?? [], [data]);

  const headerColumns: HeaderColumn[] = useMemo(
    () => [
      { id: 'sender', header: ts.columns.sender, width: 'flex-1 min-w-0' },
      { id: 'latest', header: ts.columns.latestSubject, width: 'hidden lg:block flex-1 min-w-0' },
      { id: 'emails', header: ts.columns.emails, width: 'w-[70px]' },
      { id: 'lastReceived', header: ts.columns.lastReceived, width: 'w-[130px]' },
      // Over the row's action; see ACTION_CELL_CLASS.
      { id: 'action', header: '', width: 'w-[110px]' },
    ],
    [ts],
  );

  const filterConfigs: FilterConfig[] = useMemo(
    () => [
      {
        field: STATUS_FIELD,
        label: t.common.labels.status,
        // Two values, so "is not" says nothing new: picking Status opens the values at once.
        operators: ['is'],
        options: [
          { value: 'active', label: ts.filterActive },
          { value: 'unsubscribed', label: ts.filterUnsubscribed },
        ],
      },
    ],
    [t, ts],
  );

  const groups: GroupConfig<MailSubscription>[] = useMemo(
    () => [
      { id: 'active', label: ts.filterActive, filter: (sub) => sub.status === 'active', sortOrder: 0 },
      { id: 'unsubscribed', label: ts.filterUnsubscribed, filter: (sub) => sub.status === 'unsubscribed', sortOrder: 1 },
    ],
    [ts],
  );

  const applyFilters = useCallback(
    (list: MailSubscription[], filters: ActiveFilter[]) => list.filter((sub) => matchesFilters(sub, filters)),
    [],
  );

  const handleScan = async () => {
    if (!accountId || scan.isPending) return;
    try {
      const res = await scan.mutateAsync(accountId);
      toast.success(
        interpolate(ts.scanComplete, {
          scanned: res.data.scanned,
          subscriptions: res.data.subscriptions,
        }),
      );
    } catch {
      toast.error(ts.scanFailed);
    }
  };

  const handleUnsubscribe = async (sub: MailSubscription) => {
    // Open synchronously inside the click so the popup blocker allows it.
    if (isLinkOnly(sub)) openInNewTab(sub.unsubscribeUrl!);
    try {
      const res = await unsubscribe.mutateAsync(sub.id);
      notifyUnsubscribed(ts, sub, res.data);
    } catch {
      toast.error(interpolate(ts.failed, { sender: senderLabel(sub) }));
    } finally {
      setPending(null);
    }
  };

  if (accountsLoading) return <MailSubscriptionsSkeleton />;

  if (accountsFailed && !accountsData) return <MailLoadError onRetry={() => void refetchAccounts()} />;

  if (!accountId) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState icon={MailX} title={ts.noAccount} description={ts.description} />
      </div>
    );
  }

  const busyId = unsubscribe.isPending ? unsubscribe.variables : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <EntityList<MailSubscription>
          items={subscriptions}
          isLoading={isLoading}
          error={null}
          headerColumns={headerColumns}
          filters={filterConfigs}
          applyFilters={applyFilters}
          groups={groups}
          renderRow={(sub) => (
            <SubscriptionRow key={sub.id} sub={sub} dateLocale={dateLocale} busy={busyId === sub.id} onUnsubscribe={setPending} />
          )}
          searchPlaceholder={ts.searchPlaceholder}
          searchFields={['senderName', 'senderEmail', 'lastSubject']}
          leftActionButtons={<MailboxSelect accounts={accounts} value={accountId} onChange={setSelectedAccountId} />}
          actionButtons={<ScanButton scanning={scan.isPending} onScan={handleScan} />}
          emptyState={{
            icon: <SubscriptionsIllustration />,
            title: ts.empty,
            description: ts.emptyDescription,
            action: {
              label: scan.isPending ? ts.scanning : ts.scan,
              onClick: handleScan,
              icon: scan.isPending ? <Loader2 className="mr-0.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-0.5 h-4 w-4" />,
            },
          }}
          noResultsState={{
            title: ts.noResults,
            description: ts.noResultsDescription,
            clearLabel: t.common.actions.clearSearch,
          }}
        />
      </div>

      <UnsubscribeConfirmDialog pending={pending} onCancel={() => setPending(null)} onConfirm={handleUnsubscribe} />
    </div>
  );
}
