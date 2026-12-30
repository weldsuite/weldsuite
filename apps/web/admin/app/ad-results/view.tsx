import { useMemo, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { groupAdResults, totalAdResults, type AdGrouping, type AdResult } from '@/lib/ad-results';
import { formatCents } from '@/lib/billing-format';
import { adminCopy, formatNumber } from '@/lib/i18n';
import type { AdResultsPageData } from './data';

const CURRENCY = 'EUR';

function Counts({ row }: Readonly<{ row: Pick<AdResult, 'checkouts' | 'trials' | 'customers' | 'paidCents'> }>) {
  return (
    <>
      <TableCell className="text-right tabular-nums">{formatNumber(row.checkouts)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatNumber(row.trials)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatNumber(row.customers)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCents(row.paidCents, CURRENCY)}</TableCell>
    </>
  );
}

export function AdResultsPage({ workspaces }: Readonly<AdResultsPageData>) {
  const copy = adminCopy().adResults;
  const [grouping, setGrouping] = useState<AdGrouping>('campaign');
  const rows = useMemo(() => groupAdResults(workspaces, grouping), [workspaces, grouping]);
  const total = useMemo(() => totalAdResults(rows), [rows]);
  const detailLabel = grouping === 'content' ? copy.ad : copy.keyword;
  const labelColumns = grouping === 'campaign' ? 2 : 3;

  return (
    <PageContent>
      <PageBody className="space-y-6">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <Megaphone className="h-6 w-6 text-primary" aria-hidden />
              {copy.title}
            </span>
          }
          description={copy.description}
        />

        <SegmentedControl<AdGrouping>
          ariaLabel={copy.groupBy}
          value={grouping}
          onChange={setGrouping}
          options={[
            { value: 'campaign', label: copy.campaign },
            { value: 'content', label: copy.ad },
            { value: 'term', label: copy.keyword },
          ]}
        />

        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{copy.campaign}</TableHead>
                {grouping !== 'campaign' && <TableHead>{detailLabel}</TableHead>}
                <TableHead>{copy.source}</TableHead>
                <TableHead className="text-right">{copy.checkouts}</TableHead>
                <TableHead className="text-right">{copy.trials}</TableHead>
                <TableHead className="text-right">{copy.customers}</TableHead>
                <TableHead className="text-right">{copy.revenue}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={labelColumns + 4} className="py-10 text-center text-sm text-muted-foreground">
                    {copy.empty}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="font-medium">{row.fromAd ? (row.campaign ?? copy.unnamed) : copy.noAd}</TableCell>
                  {grouping !== 'campaign' && <TableCell>{row.fromAd ? (row.detail ?? copy.unnamed) : '—'}</TableCell>}
                  <TableCell>{row.source ?? '—'}</TableCell>
                  <Counts row={row} />
                </TableRow>
              ))}
            </TableBody>
            {rows.some((row) => row.fromAd) && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={labelColumns}>{copy.total}</TableCell>
                  <Counts row={total} />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </div>
      </PageBody>
    </PageContent>
  );
}
