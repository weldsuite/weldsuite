import { useMemo, useState } from 'react';
import { formatDistanceToNow, type Locale } from 'date-fns';
import { nl } from 'date-fns/locale';
import { toast } from 'sonner';
import { Loader2, MailX, RefreshCw } from 'lucide-react';
import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { SearchInput } from '@weldsuite/ui/components/search-input';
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
import { PageLoader } from '@weldsuite/ui/components/page-loader';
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
  type SubscriptionLabels,
} from '../lib/unsubscribe';

type StatusFilter = 'active' | 'unsubscribed';

/** True when mail from the sender arrived after the user unsubscribed. */
function isStillSending(sub: MailSubscription): boolean {
  return (
    sub.status === 'unsubscribed' &&
    !!sub.unsubscribedAt &&
    new Date(sub.lastReceivedAt) > new Date(sub.unsubscribedAt)
  );
}

/** Matches a lower-cased search on the sender's address, name or latest subject. */
function matchesQuery(sub: MailSubscription, q: string): boolean {
  if (!q) return true;
  return [sub.senderEmail, sub.senderName, sub.lastSubject].some((field) =>
    (field ?? '').toLowerCase().includes(q),
  );
}

function emptyTitleFor(ts: SubscriptionLabels, query: string, status: StatusFilter): string {
  if (query) return ts.noResults;
  return status === 'active' ? ts.empty : ts.emptyUnsubscribed;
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
      <Button variant="outline" size="sm" onClick={() => onUnsubscribe(sub)} disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        {ts.unsubscribe}
      </Button>
    );
  }
  return <span className="text-xs text-muted-foreground">{ts.noUnsubscribeOption}</span>;
}

function SenderCell({ sub, lastReceived }: Readonly<{ sub: MailSubscription; lastReceived: string }>) {
  const { t, plural } = useI18n();
  const ts = t.mail.subscriptions;
  const sender = senderLabel(sub);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-8 shrink-0">
        <AvatarFallback className="bg-muted text-xs font-semibold uppercase text-muted-foreground">
          {sender.charAt(0)}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{sender}</p>
        {sub.senderName && <p className="truncate text-xs text-muted-foreground">{sub.senderEmail}</p>}
        {/* Small screens hide the count and date columns; show them here instead. */}
        <p className="truncate text-xs text-muted-foreground sm:hidden">
          {plural(sub.messageCount, { one: ts.emailCountOne, other: ts.emailCount })}
          {' · '}
          {interpolate(ts.lastReceived, { time: lastReceived })}
        </p>
      </div>
    </div>
  );
}

function subscriptionColumns({
  ts,
  dateLocale,
  busyId,
  onUnsubscribe,
}: {
  ts: SubscriptionLabels;
  dateLocale: Locale | undefined;
  busyId: string | undefined;
  onUnsubscribe: (sub: MailSubscription) => void;
}): ListTableColumn<MailSubscription>[] {
  return [
    {
      id: 'sender',
      header: ts.columns.sender,
      className: 'flex-1 min-w-[12rem]',
      cell: (sub) => <SenderCell sub={sub} lastReceived={relativeTime(sub.lastReceivedAt, dateLocale)} />,
    },
    {
      id: 'latest',
      header: ts.columns.latestSubject,
      className: 'flex-1 hidden lg:flex',
      cell: (sub) => <span className="truncate text-sm text-muted-foreground">{sub.lastSubject ?? '—'}</span>,
    },
    {
      id: 'emails',
      header: ts.columns.emails,
      width: 'w-16',
      align: 'right',
      className: 'hidden sm:flex',
      cell: (sub) => <span className="text-sm tabular-nums">{sub.messageCount}</span>,
    },
    {
      id: 'lastReceived',
      header: ts.columns.lastReceived,
      width: 'w-32',
      className: 'hidden sm:flex',
      cell: (sub) => (
        <span className="truncate text-xs text-muted-foreground">{relativeTime(sub.lastReceivedAt, dateLocale)}</span>
      ),
    },
    {
      id: 'action',
      header: <span className="sr-only">{ts.columns.action}</span>,
      width: 'w-36',
      align: 'right',
      cell: (sub) => <SubscriptionAction sub={sub} busy={busyId === sub.id} onUnsubscribe={onUnsubscribe} />,
    },
  ];
}

function ScanButton({ scanning, onScan }: Readonly<{ scanning: boolean; onScan: () => void }>) {
  const { t } = useI18n();
  const ts = t.mail.subscriptions;
  return (
    <Button variant="outline" onClick={onScan} disabled={scanning}>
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
      <SelectTrigger size="sm" className="w-56" aria-label={t.mail.subscriptions.account}>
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

export default function SubscriptionsPage() {
  const { t, language } = useI18n();
  const ts = t.mail.subscriptions;

  useBreadcrumbs([
    { label: t.mail.inboxPage.mailBreadcrumb, href: '/weldmail' },
    { label: ts.title },
  ]);

  const { data: accountsData, isLoading: accountsLoading } = useMailAccounts();
  const accounts = accountsData?.data ?? [];
  const [selectedAccountId, setSelectedAccountId] = useState<string>();
  const accountId = selectedAccountId ?? (accounts.find((a) => a.isDefault) ?? accounts[0])?.id;

  const [status, setStatus] = useState<StatusFilter>('active');
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<MailSubscription | null>(null);

  const { data, isLoading } = useMailSubscriptions(accountId);
  const scan = useScanMailSubscriptions();
  const unsubscribe = useUnsubscribeMailSubscription();

  const all = useMemo(() => data?.data ?? [], [data]);
  const counts = useMemo(
    () => ({
      active: all.filter((s) => s.status === 'active').length,
      unsubscribed: all.filter((s) => s.status === 'unsubscribed').length,
    }),
    [all],
  );
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((s) => s.status === status && matchesQuery(s, q));
  }, [all, status, query]);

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

  if (accountsLoading) return <PageLoader fullScreen={false} />;

  if (!accountId) {
    return (
      <DashboardPage title={ts.title} description={ts.description}>
        <EmptyState icon={MailX} title={ts.noAccount} />
      </DashboardPage>
    );
  }

  const tabs: PageTab[] = [
    { id: 'active', label: ts.filterActive, count: counts.active },
    { id: 'unsubscribed', label: ts.filterUnsubscribed, count: counts.unsubscribed },
  ];

  const columns = subscriptionColumns({
    ts,
    dateLocale: language === 'nl' ? nl : undefined,
    busyId: unsubscribe.isPending ? unsubscribe.variables : undefined,
    onUnsubscribe: setPending,
  });

  const offerScan = !query && status === 'active';

  return (
    <DashboardPage
      title={ts.title}
      description={ts.description}
      actions={<ScanButton scanning={scan.isPending} onScan={handleScan} />}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTabs
          tabs={tabs}
          activeTab={status}
          onTabChange={(id) => setStatus(id as StatusFilter)}
          // The basis keeps both tabs whole: the filters wrap below them first.
          className="min-w-0 flex-1 basis-60"
        />
        <div className="flex flex-wrap items-center gap-2">
          <MailboxSelect accounts={accounts} value={accountId} onChange={setSelectedAccountId} />
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={ts.searchPlaceholder}
            aria-label={ts.searchPlaceholder}
            className="w-64"
          />
        </div>
      </div>

      {isLoading ? (
        <PageLoader fullScreen={false} />
      ) : (
        <ListTable
          columns={columns}
          data={visible}
          rowKey={(sub) => sub.id}
          emptyState={{
            icon: <MailX className="mb-3 size-8 text-muted-foreground/60" />,
            title: emptyTitleFor(ts, query, status),
            description: offerScan ? ts.emptyDescription : undefined,
            action: offerScan ? { label: scan.isPending ? ts.scanning : ts.scan, onClick: handleScan } : undefined,
          }}
        />
      )}

      <UnsubscribeConfirmDialog pending={pending} onCancel={() => setPending(null)} onConfirm={handleUnsubscribe} />
    </DashboardPage>
  );
}
