import { useMemo, useState, type ReactNode } from 'react';
import { formatDistanceToNow } from 'date-fns';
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

export default function SubscriptionsPage() {
  const { t, plural, language } = useI18n();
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
    return all.filter(
      (s) =>
        s.status === status &&
        (!q ||
          s.senderEmail.includes(q) ||
          (s.senderName ?? '').toLowerCase().includes(q) ||
          (s.lastSubject ?? '').toLowerCase().includes(q)),
    );
  }, [all, status, query]);

  const dateLocale = language === 'nl' ? nl : undefined;
  const lastReceived = (sub: MailSubscription) =>
    formatDistanceToNow(new Date(sub.lastReceivedAt), { addSuffix: true, locale: dateLocale });

  const handleScan = async () => {
    if (!accountId || scan.isPending) return;
    try {
      const res = await scan.mutateAsync(accountId);
      toast.success(
        interpolate(ts.scanComplete, {
          scanned: res.data.scanned,
          count: res.data.subscriptions,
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

  const columns: ListTableColumn<MailSubscription>[] = [
    {
      id: 'sender',
      header: ts.columns.sender,
      className: 'flex-1 min-w-[12rem]',
      cell: (sub) => {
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
                {interpolate(ts.lastReceived, { time: lastReceived(sub) })}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      id: 'latest',
      header: ts.columns.latestSubject,
      className: 'flex-1 hidden lg:flex',
      cell: (sub) => (
        <span className="truncate text-sm text-muted-foreground">{sub.lastSubject ?? '—'}</span>
      ),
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
      cell: (sub) => <span className="truncate text-xs text-muted-foreground">{lastReceived(sub)}</span>,
    },
    {
      id: 'action',
      header: <span className="sr-only">{ts.columns.action}</span>,
      width: 'w-36',
      align: 'right',
      cell: (sub) => (
        <SubscriptionAction
          sub={sub}
          busy={unsubscribe.isPending && unsubscribe.variables === sub.id}
          onUnsubscribe={setPending}
        />
      ),
    },
  ];

  let emptyTitle = ts.emptyUnsubscribed;
  if (query) emptyTitle = ts.noResults;
  else if (status === 'active') emptyTitle = ts.empty;
  const offerScan = !query && status === 'active';

  let listContent: ReactNode;
  if (isLoading) {
    listContent = <PageLoader fullScreen={false} />;
  } else {
    listContent = (
      <ListTable
        columns={columns}
        data={visible}
        rowKey={(sub) => sub.id}
        emptyState={{
          icon: <MailX className="mb-3 size-8 text-muted-foreground/60" />,
          title: emptyTitle,
          description: offerScan ? ts.emptyDescription : undefined,
          action: offerScan ? { label: scan.isPending ? ts.scanning : ts.scan, onClick: handleScan } : undefined,
        }}
      />
    );
  }

  return (
    <DashboardPage
      title={ts.title}
      description={ts.description}
      actions={
        <Button variant="outline" onClick={handleScan} disabled={scan.isPending}>
          {scan.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          {scan.isPending ? ts.scanning : ts.scan}
        </Button>
      }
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
          {accounts.length > 1 && (
            <Select value={accountId} onValueChange={setSelectedAccountId}>
              <SelectTrigger size="sm" className="w-56" aria-label={ts.account}>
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
          )}
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={ts.searchPlaceholder}
            aria-label={ts.searchPlaceholder}
            className="w-64"
          />
        </div>
      </div>

      {listContent}

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending ? interpolate(ts.confirmTitle, { sender: senderLabel(pending) }) : ''}
        description={pending ? confirmDescriptionFor(ts, pending) : ''}
        confirmLabel={ts.unsubscribe}
        cancelLabel={t.common.actions.cancel}
        variant="destructive"
        onConfirm={() => (pending ? handleUnsubscribe(pending) : undefined)}
      />
    </DashboardPage>
  );
}
