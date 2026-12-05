import Link from '@/components/link';
import { Flame, Search, TriangleAlert } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { TableCell, TableRow } from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { MailboxWarmupActions } from '@/components/warmup/mailbox-actions';
import {
  EmptyRow,
  GroupTable,
  PoolStatusBadge,
  RateText,
  Section,
  Stat,
  TableFrame,
  Th,
} from '@/components/warmup/parts';
import { formatDateTime } from '@/lib/billing-format';
import { cn } from '@/lib/utils';
import {
  PARTICIPATING_STATUSES,
  POOL_STATUSES,
  STALLED_STATUSES,
  WARMUP_MIN_INBOX_RATE,
  WARMUP_MIN_POOL_DOMAINS,
  formatRate,
  placementShare,
  poolDomainsFlag,
  shortenError,
  stalledReason,
  sumPlacement,
  type PoolStatus,
} from '@/lib/warmup-network';
import { adminCopy, fill, formatNumber, pluralText } from '@/lib/i18n';
import type { WarmupNetworkPageData } from './data';

const number = (n: number) => formatNumber(n);

const sumStatuses = (counts: Record<PoolStatus, number>, statuses: readonly PoolStatus[]) =>
  statuses.reduce((sum, status) => sum + counts[status], 0);

export function WarmupNetworkPage({
  q,
  canWrite,
  overview,
  today,
  trend,
  problems,
  mailboxes,
  mailboxTableLimit,
  trendDays,
}: Readonly<WarmupNetworkPageData>) {
  const copy = adminCopy();
  const t = copy.warmup;
  const flag = poolDomainsFlag(overview.participatingDomains);
  const taking = sumStatuses(overview.byStatus, PARTICIPATING_STATUSES);
  const stalled = sumStatuses(overview.byStatus, STALLED_STATUSES);
  const week = sumPlacement(trend);
  const weekRate = placementShare(week);

  return (
    <PageContent>
      <PageBody className="space-y-8">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <Flame className="h-6 w-6 text-primary" />
              {t.title}
            </span>
          }
          description={t.description}
        />

        {flag.belowMinimum && (
          <div role="alert" className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <p>
              <strong>{t.waitingTitle}</strong>{' '}
              {fill(t.waitingText, {
                domains: pluralText(overview.participatingDomains, t.domains),
                minimum: WARMUP_MIN_POOL_DOMAINS,
                missing: pluralText(flag.missing, t.moreDomains),
              })}
            </p>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label={t.stats.inNetwork}
            value={number(taking)}
            hint={stalled > 0 ? fill(t.stats.stalled, { count: number(stalled) }) : t.stats.noneStalled}
          />
          <Stat
            label={t.stats.domains}
            value={number(overview.participatingDomains)}
            tone={flag.belowMinimum ? 'warning' : 'default'}
            hint={
              flag.belowMinimum
                ? fill(t.stats.belowMinimum, { minimum: WARMUP_MIN_POOL_DOMAINS })
                : fill(t.stats.minimum, { minimum: WARMUP_MIN_POOL_DOMAINS })
            }
          />
          <Stat label={t.stats.sentToday} value={number(today.sent)} hint={fill(t.stats.planned, { count: number(today.planned) })} />
          <Stat
            label={fill(t.stats.placement, { days: trendDays })}
            value={formatRate(weekRate)}
            tone={weekRate !== null && weekRate < WARMUP_MIN_INBOX_RATE ? 'warning' : 'default'}
            hint={weekRate === null ? t.stats.nothingJudged : pluralText(week.inbox + week.spam + week.missing, t.stats.judged)}
          />
        </div>

        <Section title={t.poolByStatus} note={t.poolByStatusNote}>
          <ul className="flex flex-wrap gap-3">
            {POOL_STATUSES.map((status) => (
              <li key={status} className="flex items-center gap-2 rounded-lg border px-3 py-2">
                <PoolStatusBadge status={status} />
                <span className="text-sm font-medium tabular-nums">{number(overview.byStatus[status])}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title={t.today} note={fill(t.todayNote, { day: today.day })}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t.planned} value={number(today.planned)} />
            <Stat label={t.sent} value={number(today.sent)} />
            <Stat label={t.engaged} value={number(today.engaged)} hint={t.engagedHint} />
            <Stat label={t.failed} value={number(today.failed)} tone={today.failed > 0 ? 'warning' : 'default'} />
          </div>
        </Section>

        <Section title={t.trend} note={t.trendNote}>
          <TableFrame
            head={
              <>
                <Th>{t.trendColumns.day}</Th>
                <Th right>{t.trendColumns.sent}</Th>
                <Th right>{t.trendColumns.inbox}</Th>
                <Th right>{t.trendColumns.spam}</Th>
                <Th right>{t.trendColumns.missing}</Th>
                <Th right>{t.trendColumns.pending}</Th>
                <Th right>{t.trendColumns.inboxRate}</Th>
              </>
            }
          >
            {[...trend].reverse().map((day) => {
              const sent = day.inbox + day.spam + day.missing + day.pending;
              return (
                <TableRow key={day.day} className="h-10 hover:bg-muted/50">
                  <TableCell className="py-2 tabular-nums">{day.day}</TableCell>
                  <TableCell className="py-2 text-right tabular-nums">{number(sent)}</TableCell>
                  <TableCell className="py-2 text-right tabular-nums">{number(day.inbox)}</TableCell>
                  <TableCell className={cn('py-2 text-right tabular-nums', day.spam > 0 && 'text-amber-600 dark:text-amber-400')}>
                    {number(day.spam)}
                  </TableCell>
                  <TableCell className={cn('py-2 text-right tabular-nums', day.missing > 0 && 'text-amber-600 dark:text-amber-400')}>
                    {number(day.missing)}
                  </TableCell>
                  <TableCell className="py-2 text-right tabular-nums text-muted-foreground">{number(day.pending)}</TableCell>
                  <TableCell className="py-2 text-right">
                    <RateText rate={placementShare(day)} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableFrame>
        </Section>

        <Section
          title={t.breakdown}
          note={
            flag.belowMinimum
              ? fill(t.breakdownShort, { count: number(overview.participatingDomains), minimum: WARMUP_MIN_POOL_DOMAINS })
              : fill(t.breakdownOk, { count: number(overview.participatingDomains), minimum: WARMUP_MIN_POOL_DOMAINS })
          }
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <GroupTable
              title={t.byDomain}
              keyLabel={t.domain}
              rows={overview.byDomain}
              empty={t.noPoolMailboxes}
              mono
            />
            <div className="space-y-6">
              <GroupTable title={t.byType} keyLabel={t.type} rows={overview.byType} empty={t.noPoolMailboxes} />
              <GroupTable
                title={t.byWorkspace}
                keyLabel={t.workspace}
                rows={overview.byWorkspace}
                empty={t.noPoolMailboxes}
                href={(row) => `/workspaces/${row.key}`}
              />
            </div>
          </div>
          {(overview.hiddenDomains > 0 || overview.hiddenWorkspaces > 0) && (
            <p className="text-xs text-muted-foreground">
              {t.biggestOnly}
              {overview.hiddenDomains > 0 ? pluralText(overview.hiddenDomains, t.hiddenDomains) : ''}
              {overview.hiddenWorkspaces > 0 ? pluralText(overview.hiddenWorkspaces, t.hiddenWorkspaces) : ''}.
            </p>
          )}
        </Section>

        <Section
          title={t.needsAttention}
          note={t.needsAttentionNote}
        >
          <TableFrame
            head={
              <>
                <Th>{t.columns.mailbox}</Th>
                <Th>{t.columns.workspace}</Th>
                <Th>{t.columns.status}</Th>
                <Th>{t.columns.reason}</Th>
                <Th>{t.columns.lastLoginError}</Th>
                <Th>{t.columns.changed}</Th>
                <Th>
                  <span className="sr-only">{t.columns.actions}</span>
                </Th>
              </>
            }
          >
            {problems.length === 0 && <EmptyRow colSpan={7}>{t.allTakingPart}</EmptyRow>}
            {problems.map((row) => (
              <TableRow key={row.id} className="h-12 hover:bg-muted/50">
                <TableCell className="py-2 text-sm font-medium">{row.email}</TableCell>
                <TableCell className="py-2 text-xs">
                  <Link href={`/workspaces/${row.workspaceId}`} className="underline-offset-2 hover:underline">
                    {row.workspaceName ?? row.workspaceId}
                  </Link>
                </TableCell>
                <TableCell className="py-2">
                  <PoolStatusBadge status={row.status} />
                </TableCell>
                <TableCell className="py-2 text-xs">{stalledReason(row)}</TableCell>
                <TableCell className="max-w-xs py-2 text-xs">
                  {row.lastLoginError ? (
                    <span title={row.lastLoginError}>{shortenError(row.lastLoginError)}</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                  {row.lastLoginErrorAt && (
                    <span className="block text-muted-foreground">{formatDateTime(row.lastLoginErrorAt)}</span>
                  )}
                </TableCell>
                <TableCell className="py-2 text-xs tabular-nums text-muted-foreground">{formatDateTime(row.updatedAt)}</TableCell>
                <TableCell className="py-2 text-right">
                  <MailboxWarmupActions mailbox={row} canWrite={canWrite} />
                </TableCell>
              </TableRow>
            ))}
          </TableFrame>
        </Section>

        <Section
          title={t.mailboxes}
          note={
            mailboxes.total > mailboxes.rows.length
              ? fill(t.showingSome, { shown: number(mailboxes.rows.length), total: number(mailboxes.total) })
              : fill(t.inPool, { count: number(mailboxes.total) })
          }
        >
          <form method="get" action="/warmup" className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                name="q"
                aria-label={t.searchLabel}
                defaultValue={q}
                placeholder={t.searchPlaceholder}
                className="h-8 w-72 pl-9"
                maxLength={100}
              />
            </div>
            <Button type="submit" variant="outline" size="sm" className="h-8">
              {t.search}
            </Button>
            {q && (
              <Button asChild variant="ghost" size="sm" className="h-8">
                <Link href="/warmup">{t.clear}</Link>
              </Button>
            )}
          </form>

          <TableFrame
            head={
              <>
                <Th>{t.columns.mailbox}</Th>
                <Th>{t.columns.workspace}</Th>
                <Th>{t.columns.status}</Th>
                <Th right>{t.columns.rampDay}</Th>
                <Th right>{t.columns.inbox3d}</Th>
                <Th right>{t.columns.inbox7d}</Th>
                <Th right>{t.columns.sent7d}</Th>
                <Th right>{t.columns.spamRescues7d}</Th>
                <Th>
                  <span className="sr-only">{t.columns.actions}</span>
                </Th>
              </>
            }
          >
            {mailboxes.rows.length === 0 && (
              <EmptyRow colSpan={9}>{q ? t.noMatch : t.noPoolMailboxes}</EmptyRow>
            )}
            {mailboxes.rows.map((row) => (
              <TableRow key={row.id} className="h-12 hover:bg-muted/50">
                <TableCell className="py-2">
                  <span className="block text-sm font-medium">{row.email}</span>
                  <span className="block text-xs text-muted-foreground">{row.mailboxType}</span>
                </TableCell>
                <TableCell className="py-2 text-xs">
                  <Link href={`/workspaces/${row.workspaceId}`} className="underline-offset-2 hover:underline">
                    {row.workspaceName ?? row.workspaceId}
                  </Link>
                </TableCell>
                <TableCell className="py-2">
                  <PoolStatusBadge status={row.status} />
                </TableCell>
                <TableCell className="py-2 text-right tabular-nums">{row.rampDay}</TableCell>
                <TableCell className="py-2 text-right">
                  <RateText rate={row.inboxRate3d} />
                </TableCell>
                <TableCell className="py-2 text-right">
                  <RateText rate={row.inboxRate7d} />
                </TableCell>
                <TableCell className="py-2 text-right tabular-nums">{number(row.sent7d)}</TableCell>
                <TableCell className="py-2 text-right tabular-nums">{number(row.spamRescues7d)}</TableCell>
                <TableCell className="py-2 text-right">
                  <MailboxWarmupActions mailbox={row} canWrite={canWrite} />
                </TableCell>
              </TableRow>
            ))}
          </TableFrame>
          {mailboxes.total > mailboxTableLimit && !q && (
            <p className="text-xs text-muted-foreground">{fill(t.firstOnly, { limit: mailboxTableLimit })}</p>
          )}
        </Section>
      </PageBody>
    </PageContent>
  );
}
