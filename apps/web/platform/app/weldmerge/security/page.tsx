import { useMemo } from 'react';
import { AlertTriangle, Flame, ShieldAlert, ShieldCheck, Timer } from 'lucide-react';
import { EmptyState, EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { MergeSecurityOverviewSkeleton } from '@/app/weldmerge/skeletons';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import {
  MERGE_FINDING_KINDS,
  MERGE_SEVERITIES,
  type MergeSecurityOverview,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { KpiCardLink } from '@/components/kpi-card-link';
import { useMergeSecurityOverview } from '@/hooks/queries/use-merge-security-queries';
import { formatMediumDate } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { fill, relativeTime } from '../lib/format';
import { WELDMERGE_SETTINGS_PATH } from '../lib/settings-path';
import { FindingRow } from './components/finding-row';
import { ScanStatusBadge } from './components/security-badges';
import { SecurityGate } from './components/security-gate';
import { findingsHref } from './lib/security';

type RepositoryRow = MergeSecurityOverview['repositories'][number];

/** Security overview: what is open, which repositories need attention, what is past its deadline. */
export default function WeldMergeSecurityPage() {
  return (
    <SecurityGate>
      <SecurityOverview />
    </SecurityGate>
  );
}

function SecurityOverview() {
  const { t, language } = useI18n();
  const tm = t.weldmerge;
  const ts = tm.security;
  const to = ts.overview;
  const router = useRouter();
  const overview = useMergeSecurityOverview(undefined);

  const data = overview.data;
  const trend = useMemo(() => {
    const days = data?.trend ?? [];
    return { opened: days.reduce((sum, day) => sum + day.opened, 0), fixed: days.reduce((sum, day) => sum + day.fixed, 0) };
  }, [data?.trend]);

  if (overview.isLoading) return <MergeSecurityOverviewSkeleton />;
  if (overview.isError || !data) {
    return (
      <div className="p-6">
        <ErrorState message={ts.loadFailed} retryLabel={tm.retry} onRetry={() => void overview.refetch()} />
      </div>
    );
  }

  const { totals, scanning } = data;
  const kinds = MERGE_FINDING_KINDS.filter((kind) => Object.values(data.byKind[kind] ?? {}).some((count) => count > 0));

  const columns: ListTableColumn<RepositoryRow>[] = [
    {
      id: 'repository',
      header: to.columns.repository,
      className: 'flex-1 min-w-[12rem]',
      cell: (row) => <span className="truncate text-sm font-medium">{row.repository.fullName}</span>,
    },
    {
      id: 'open',
      header: to.columns.open,
      width: 'w-[5rem]',
      align: 'right',
      cell: (row) => <span className="text-sm tabular-nums">{row.open}</span>,
    },
    {
      id: 'critical',
      header: to.columns.critical,
      width: 'w-[5rem]',
      align: 'right',
      className: 'hidden sm:flex',
      cell: (row) => <span className="text-sm tabular-nums">{row.critical}</span>,
    },
    {
      id: 'high',
      header: to.columns.high,
      width: 'w-[5rem]',
      align: 'right',
      className: 'hidden sm:flex',
      cell: (row) => <span className="text-sm tabular-nums">{row.high}</span>,
    },
    {
      id: 'knownExploited',
      header: to.columns.knownExploited,
      width: 'w-[7rem]',
      align: 'right',
      className: 'hidden lg:flex',
      cell: (row) => <span className="text-sm tabular-nums">{row.knownExploited}</span>,
    },
    {
      id: 'lastScan',
      header: to.columns.lastScan,
      width: 'w-[12rem]',
      className: 'hidden md:flex',
      cell: (row) =>
        row.lastScan ? (
          <span className="flex items-center gap-2">
            <ScanStatusBadge status={row.lastScan.status} />
            <span className="text-xs text-muted-foreground">
              {relativeTime(row.lastScan.finishedAt ?? row.lastScan.queuedAt, language, tm.justNow)}
            </span>
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{to.neverScanned}</span>
        ),
    },
    {
      id: 'dependencies',
      header: ts.dependencies.title,
      width: 'w-[8rem]',
      cell: (row) => (
        <Link
          href={`/weldmerge/security/repositories/${row.repository.id}`}
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
          aria-label={`${ts.dependencies.title}: ${row.repository.fullName}`}
        >
          {ts.dependencies.viewDependencies}
        </Link>
      ),
    },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">{to.title}</h1>
            <p className="text-sm text-muted-foreground">{ts.description}</p>
          </div>
          <Link href={findingsHref()} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {to.allFindings}
          </Link>
        </div>

        {!scanning.available && <InfoBanner variant="warning">{to.scanningUnavailable}</InfoBanner>}
        {scanning.available && !scanning.vulndb && <InfoBanner variant="warning">{to.vulndbUnavailable}</InfoBanner>}

        <KpiGrid className="lg:grid-cols-5">
          <KpiCardLink label={to.open} value={totals.open} icon={ShieldAlert} href={findingsHref()} />
          <KpiCardLink
            label={to.critical}
            value={totals.critical}
            icon={AlertTriangle}
            tone={totals.critical > 0 ? 'danger' : 'default'}
            href={findingsHref({ severity: 'critical' })}
          />
          <KpiCardLink
            label={to.high}
            value={totals.high}
            icon={AlertTriangle}
            tone={totals.high > 0 ? 'warning' : 'default'}
            href={findingsHref({ severity: 'high' })}
          />
          <KpiCardLink
            label={to.knownExploited}
            value={totals.knownExploited}
            icon={Flame}
            tone={totals.knownExploited > 0 ? 'danger' : 'default'}
            href={findingsHref({ knownExploited: true })}
          />
          <KpiCardLink
            label={to.slaBreached}
            value={totals.slaBreached}
            icon={Timer}
            tone={totals.slaBreached > 0 ? 'warning' : 'default'}
          />
        </KpiGrid>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <SectionCard title={to.repositories} description={to.repositoriesHint} contentClassName="px-0 pb-0">
            {data.repositories.length === 0 ? (
              <div className="px-6 pb-6">
                <EmptyState
                  icon={ShieldCheck}
                  title={to.repositoriesEmpty}
                  description={to.repositoriesEmptyHint}
                  action={
                    <Link href={WELDMERGE_SETTINGS_PATH} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                      {tm.pullRequests.openProviders}
                    </Link>
                  }
                />
              </div>
            ) : (
              <ListTable
                columns={columns}
                data={data.repositories}
                rowKey={(row) => row.repository.id}
                rowLabel={(row) => row.repository.fullName}
                onRowClick={(row) => router.push(findingsHref({ repositoryId: row.repository.id }))}
                dense
              />
            )}
          </SectionCard>

          <div className="space-y-6">
            <SectionCard title={to.byKind}>
              {kinds.length === 0 ? (
                <EmptyText>{to.byKindEmpty}</EmptyText>
              ) : (
                <ul className="space-y-2">
                  {kinds.map((kind) => {
                    const counts = data.byKind[kind] ?? {};
                    const total = MERGE_SEVERITIES.reduce((sum, severity) => sum + (counts[severity] ?? 0), 0);
                    return (
                      <li key={kind}>
                        <Link
                          href={findingsHref({ kind })}
                          className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                        >
                          <span>{ts.kindPlural[kind]}</span>
                          <span className="tabular-nums text-muted-foreground">
                            {MERGE_SEVERITIES.filter((severity) => (counts[severity] ?? 0) > 0)
                              .slice(0, 2)
                              .map((severity) => `${counts[severity]} ${ts.severity[severity].toLowerCase()}`)
                              .join(', ')}
                            {' · '}
                            <span className="font-medium text-foreground">{total}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </SectionCard>

            <SectionCard title={to.trend}>
              <p className="text-sm">
                {fill(to.trendOpened, { count: trend.opened })} · {fill(to.trendFixed, { count: trend.fixed })}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {scanning.maxRepositories > 0
                  ? fill(to.scannedRepositories, { count: scanning.scannedRepositories, max: scanning.maxRepositories })
                  : fill(to.scannedRepositoriesUnlimited, { count: scanning.scannedRepositories })}
                {scanning.vulndb && ` · ${fill(to.vulndbVersion, { date: formatMediumDate(scanning.vulndb.refreshedAt, language) })}`}
              </p>
            </SectionCard>
          </div>
        </div>

        <SectionCard title={to.slaBreaches} description={to.slaBreachesHint} contentClassName="px-0 pb-0">
          {data.slaBreaches.length === 0 ? (
            <EmptyText>{to.slaBreachesEmpty}</EmptyText>
          ) : (
            <ul className="divide-y border-t">
              {data.slaBreaches.map((finding) => (
                <li key={finding.id}>
                  <FindingRow finding={finding} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
