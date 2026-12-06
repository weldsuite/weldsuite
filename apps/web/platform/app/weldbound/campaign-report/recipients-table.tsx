/** The campaign's recipients: one row per send with its status and engagement; filter by status, search by address, load more. */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { BOUND_SEND_STATUSES, type BoundSend, type BoundSendStatus } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useBoundRecipients } from '@/hooks/queries/use-bound-queries';
import { useReachFormat } from '@/lib/reach/format';

const TONES: Record<BoundSendStatus, SoftTone> = {
  queued: 'neutral',
  submitting: 'neutral',
  submitted: 'neutral',
  delivered: 'success',
  deferred: 'warning',
  bounced: 'danger',
  failed: 'danger',
  skipped: 'neutral',
  unknown: 'neutral',
};

export function RecipientsTable({ campaignId }: Readonly<{ campaignId: string }>) {
  const t = useTranslations();
  const [status, setStatus] = useState<BoundSendStatus | undefined>();
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const query = useBoundRecipients(campaignId, { status, search: search || undefined });
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);

  let body: ReactNode;
  if (query.isLoading) body = <Skeleton className="h-40 w-full" />;
  else if (query.isError) body = <ErrorState message={t('weldbound.report.recipients.failed')} onRetry={() => void query.refetch()} />;
  else if (rows.length > 0) body = <RecipientRows rows={rows} />;
  else body = <EmptyText>{status || search ? t('weldbound.report.recipients.noResults') : t('weldbound.report.recipients.empty')}</EmptyText>;

  return (
    <section aria-labelledby="weldbound-recipients-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="weldbound-recipients-title" className="text-base font-semibold">
          {t('weldbound.report.recipients.title')}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput className="w-56" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder={t('weldbound.report.recipients.search')} aria-label={t('weldbound.report.recipients.search')} />
          <FilterSelect
            value={status}
            onChange={(value) => setStatus(value as BoundSendStatus | undefined)}
            options={BOUND_SEND_STATUSES.map((value) => ({ value, label: t(`weldbound.report.sendStatus.${value}`) }))}
            allLabel={t('weldbound.report.recipients.allStatuses')}
            ariaLabel={t('weldbound.report.recipients.statusFilter')}
          />
        </div>
      </div>
      {body}
      {query.hasNextPage && (
        <div className="flex justify-center">
          <Button type="button" variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? t('weldbound.report.recipients.loading') : t('weldbound.report.recipients.loadMore')}
          </Button>
        </div>
      )}
    </section>
  );
}

function RecipientRows({ rows }: Readonly<{ rows: BoundSend[] }>) {
  const t = useTranslations();
  const format = useReachFormat();
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('weldbound.report.recipients.email')}</TableHead>
            <TableHead>{t('weldbound.report.recipients.status')}</TableHead>
            <TableHead className="hidden md:table-cell">{t('weldbound.report.recipients.deliveredAt')}</TableHead>
            <TableHead className="text-right">{t('weldbound.report.recipients.opens')}</TableHead>
            <TableHead className="text-right">{t('weldbound.report.recipients.clicks')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((send) => (
            <TableRow key={send.id}>
              <TableCell className="max-w-64 truncate font-medium">{send.email}</TableCell>
              <TableCell>
                <SoftBadge tone={TONES[send.status]}>{t(`weldbound.report.sendStatus.${send.status}`)}</SoftBadge>
                {(send.skipReason || send.error) && <span className="ml-2 text-xs text-muted-foreground">{send.skipReason ?? send.error}</span>}
              </TableCell>
              <TableCell className="hidden text-muted-foreground md:table-cell">{send.deliveredAt ? format.dateTime(send.deliveredAt) : '—'}</TableCell>
              <TableCell className="text-right tabular-nums">{format.number(send.openCount)}</TableCell>
              <TableCell className="text-right tabular-nums">{format.number(send.clickCount)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
