import { useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { Label } from '@weldsuite/ui/components/label';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { MergeRowsSkeleton } from '@/app/weldmerge/skeletons';
import { useShiftRangeSelect } from '@/hooks/use-shift-range-select';
import { withRangeSelected } from '@/lib/range-selection';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import {
  MERGE_FINDING_KINDS,
  MERGE_FINDING_STATUSES,
  MERGE_SEVERITIES,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';
import {
  useBulkMergeFindings,
  useCreateMergeFindingIssues,
  useMergeFindings,
  useMergeSecurityOverview,
} from '@/hooks/queries/use-merge-security-queries';
import { formatMediumDate } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter, useSearchParams } from '@/lib/router';
import { fill, relativeTime } from '../../lib/format';
import { DismissDialog, type DismissValues } from '../components/dismiss-dialog';
import { findingPath } from '../components/finding-row';
import { FindingStatusBadge, KnownExploitedBadge, MergeSeverityBadge } from '../components/security-badges';
import { SecurityGate } from '../components/security-gate';
import {
  findingFiltersToQuery,
  findingFiltersToSearch,
  findingSubject,
  groupFindings,
  hasActiveFilters,
  parseFindingFilters,
  slaState,
  type FindingFilters,
  type FindingGroup,
} from '../lib/security';

/** Findings of every scanned repository, filtered through the URL, with bulk triage. */
export default function WeldMergeFindingsPage() {
  return (
    <SecurityGate>
      <FindingsList />
    </SecurityGate>
  );
}

function FindingsList() {
  const { t, language } = useI18n();
  const tm = t.weldmerge;
  const ts = tm.security;
  const tf = ts.findings;
  const router = useRouter();
  const search = useSearchParams();
  const canTriage = useCan('merge_security:triage');
  const canCreateIssues = useCan('merge_issues:create');

  const filters = useMemo(() => parseFindingFilters(search), [search]);
  const findings = useMergeFindings(findingFiltersToQuery(filters));
  const overview = useMergeSecurityOverview(undefined);
  const bulk = useBulkMergeFindings();
  const createIssues = useCreateMergeFindingIssues();

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dismissing, setDismissing] = useState(false);
  const [queryText, setQueryText] = useState(filters.q ?? '');

  const setFilters = (next: FindingFilters) => {
    const query = findingFiltersToSearch(next);
    router.replace(query ? `/weldmerge/security/findings?${query}` : '/weldmerge/security/findings');
  };
  const update = (patch: Partial<FindingFilters>) => setFilters({ ...filters, ...patch });

  // The text box leads, the URL follows once typing pauses; a change of the URL from elsewhere (back, a link) wins.
  useEffect(() => setQueryText(filters.q ?? ''), [filters.q]);
  useEffect(() => {
    const trimmed = queryText.trim();
    if (trimmed === (filters.q ?? '')) return;
    const timer = setTimeout(() => update({ q: trimmed || undefined }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `update` only closes over the current filters
  }, [queryText]);

  // A change of filters or list drops what was selected.
  const filterKey = findingFiltersToSearch(filters);
  useEffect(() => setSelected(new Set()), [filterKey]);

  const rows = useMemo(() => {
    const all = findings.data?.findings ?? [];
    return filters.group === 'rule' ? groupFindings(all) : all.map<FindingGroup>((finding) => ({ key: finding.id, ruleId: finding.ruleId, filePath: finding.filePath, findings: [finding] }));
  }, [findings.data?.findings, filters.group]);

  const allIds = useMemo(() => rows.flatMap((row) => row.findings.map((finding) => finding.id)), [rows]);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(allIds));
  const toggleGroup = (group: FindingGroup) => {
    const ids = group.findings.map((finding) => finding.id);
    const every = ids.every((id) => selected.has(id));
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) if (every) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // A row is a group of findings: its box ticks, or unticks, all of them.
  const findingIdsOf = (keys: readonly string[]) =>
    rows.filter((row) => keys.includes(row.key)).flatMap((row) => row.findings.map((finding) => finding.id));
  const { checkboxProps } = useShiftRangeSelect({
    isSelected: (key) => findingIdsOf([key]).every((id) => selected.has(id)),
    setSelected: (keys, on) => setSelected((current) => withRangeSelected(current, findingIdsOf(keys), on)),
  });

  const selectedIds = [...selected];
  const selectedKinds = useMemo(
    () => (findings.data?.findings ?? []).filter((finding) => selected.has(finding.id)).map((finding) => finding.kind),
    [findings.data?.findings, selected],
  );
  const showingOpen = (filters.status ?? 'open') === 'open';
  const repositoryOptions = (overview.data?.repositories ?? []).map((row) => ({ value: row.repository.id, label: row.repository.fullName }));

  const dismissSelected = async (values: DismissValues) => {
    try {
      const result = await bulk.mutateAsync({ ids: selectedIds, action: 'dismiss', ...values });
      toast.success(fill(tf.bulkDismissed, { count: result.updated }));
      setSelected(new Set());
    } catch {
      toast.error(tf.actionFailed);
      throw new Error('bulk dismiss failed');
    }
  };

  const reopenSelected = async () => {
    try {
      const result = await bulk.mutateAsync({ ids: selectedIds, action: 'reopen' });
      toast.success(fill(tf.bulkReopened, { count: result.updated }));
      setSelected(new Set());
    } catch {
      toast.error(tf.actionFailed);
    }
  };

  const makeIssues = async () => {
    try {
      const result = await createIssues.mutateAsync({ ids: selectedIds.slice(0, 100) });
      toast.success(fill(tf.issuesCreated, { count: result.issues.length }));
      setSelected(new Set());
    } catch {
      toast.error(tf.actionFailed);
    }
  };

  const columns: ListTableColumn<FindingGroup>[] = [
    ...(canTriage
      ? [
          {
            id: 'select',
            header: <Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label={tf.selectAll} />,
            width: 'w-[2rem]',
            cell: (group: FindingGroup) => {
              const first = group.findings[0];
              if (!first) return null;
              return (
                // The row itself opens the finding; the box only selects.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                <span onClick={(event) => event.stopPropagation()}>
                  <Checkbox
                    checked={group.findings.every((finding) => selected.has(finding.id))}
                    onCheckedChange={() => toggleGroup(group)}
                    {...checkboxProps(group.key)}
                    aria-label={fill(tf.selectOne, { title: first.title })}
                  />
                </span>
              );
            },
          } satisfies ListTableColumn<FindingGroup>,
        ]
      : []),
    {
      id: 'severity',
      header: tf.columns.severity,
      width: 'w-[6.5rem]',
      cell: (group) => {
        const first = group.findings[0];
        return first ? <MergeSeverityBadge severity={first.severity} /> : null;
      },
    },
    {
      id: 'finding',
      header: tf.columns.finding,
      className: 'flex-1 min-w-[14rem]',
      cell: (group) => {
        const first = group.findings[0];
        if (!first) return null;
        const subject = findingSubject(first);
        return (
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-sm font-medium">{first.title}</span>
              {first.knownExploited && <KnownExploitedBadge />}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {group.findings.length > 1 ? fill(tf.groupCount, { count: group.findings.length }) : subject}
              {group.findings.length > 1 && group.filePath ? ` · ${group.filePath}` : ''}
              {first.fromRange && ` · ${tf.fromRange}`}
            </div>
          </div>
        );
      },
    },
    {
      id: 'repository',
      header: tf.columns.repository,
      width: 'w-[12rem]',
      className: 'hidden lg:flex',
      cell: (group) => <span className="truncate text-sm text-muted-foreground">{group.findings[0]?.repository.fullName}</span>,
    },
    {
      id: 'sla',
      header: tf.columns.sla,
      width: 'w-[8rem]',
      className: 'hidden xl:flex',
      cell: (group) => {
        const first = group.findings[0];
        if (first?.status !== 'open' || !first.slaDueAt) return <span className="text-xs text-muted-foreground">{tf.noDeadline}</span>;
        const overdue = slaState(first) === 'overdue';
        return (
          <span className={overdue ? 'text-xs font-medium text-destructive' : 'text-xs text-muted-foreground'}>
            {overdue ? tf.overdue : fill(tf.dueIn, { date: formatMediumDate(first.slaDueAt, language) })}
          </span>
        );
      },
    },
    {
      id: 'seen',
      header: tf.columns.seen,
      width: 'w-[6rem]',
      className: 'hidden md:flex',
      cell: (group) => (
        <span className="text-xs text-muted-foreground">
          {group.findings[0] ? relativeTime(group.findings[0].firstSeenAt, language, tm.justNow) : ''}
        </span>
      ),
    },
    {
      id: 'status',
      header: tf.columns.status,
      width: 'w-[6.5rem]',
      cell: (group) => (group.findings[0] ? <FindingStatusBadge status={group.findings[0].status} /> : null),
    },
  ];

  let content;
  if (findings.isLoading) {
    content = <MergeRowsSkeleton columns={4} dense avatar={false} />;
  } else if (findings.isError) {
    content = <ErrorState message={ts.loadFailed} retryLabel={tm.retry} onRetry={() => void findings.refetch()} />;
  } else {
    content = (
      <>
        <ListTable
          columns={columns}
          data={rows}
          rowKey={(group) => group.key}
          rowLabel={(group) => group.findings[0]?.title ?? ''}
          onRowClick={(group) => {
            const first = group.findings[0];
            if (first) router.push(findingPath(first.id));
          }}
          dense
          emptyState={{
            icon: <ShieldCheck className="size-8 text-muted-foreground/60" />,
            title: hasActiveFilters(filters) ? tf.emptyFiltered : tf.empty,
            description: tf.emptyHint,
            action: hasActiveFilters(filters) ? { label: tf.clearFilters, onClick: () => setFilters({}) } : undefined,
          }}
        />
        {findings.hasNextPage && (
          <div className="flex justify-center p-4">
            <Button variant="outline" size="sm" onClick={() => void findings.fetchNextPage()} disabled={findings.isFetchingNextPage}>
              {tf.loadMore}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 px-4 pt-3">
        <div>
          <h1 className="text-lg font-semibold">{tf.title}</h1>
          <p className="text-sm text-muted-foreground">{tf.description}</p>
        </div>

        <search className="flex flex-wrap items-center gap-2">
          <SearchInput
            type="search"
            value={queryText}
            onChange={(event) => setQueryText(event.target.value)}
            placeholder={tf.searchPlaceholder}
            aria-label={tf.filters.search}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full sm:w-72"
          />
          <FilterSelect
            value={filters.repositoryId}
            onChange={(value) => update({ repositoryId: value })}
            options={repositoryOptions}
            allLabel={tf.filters.allRepositories}
            ariaLabel={tf.filters.repository}
          />
          <FilterSelect
            value={filters.kind}
            onChange={(value) => update({ kind: MERGE_FINDING_KINDS.find((kind) => kind === value) })}
            options={MERGE_FINDING_KINDS.map((kind) => ({ value: kind, label: ts.kind[kind] }))}
            allLabel={tf.filters.allKinds}
            ariaLabel={tf.filters.kind}
          />
          <FilterSelect
            value={filters.severity}
            onChange={(value) => update({ severity: MERGE_SEVERITIES.find((severity) => severity === value) })}
            options={MERGE_SEVERITIES.map((severity) => ({ value: severity, label: ts.severity[severity] }))}
            allLabel={tf.filters.allSeverities}
            ariaLabel={tf.filters.severity}
          />
          <FilterSelect
            value={filters.status === 'all' ? undefined : (filters.status ?? 'open')}
            onChange={(value) => update({ status: MERGE_FINDING_STATUSES.find((status) => status === value) ?? 'all' })}
            options={MERGE_FINDING_STATUSES.map((status) => ({ value: status, label: ts.status[status] }))}
            allLabel={tf.filters.allStatuses}
            ariaLabel={tf.filters.status}
          />
          <span className="flex items-center gap-2">
            <Checkbox
              id="finding-known-exploited"
              checked={filters.knownExploited === true}
              onCheckedChange={(checked) => update({ knownExploited: checked === true ? true : undefined })}
            />
            <Label htmlFor="finding-known-exploited" className="text-sm font-normal">
              {tf.filters.knownExploited}
            </Label>
          </span>
          <span className="flex items-center gap-2">
            <Checkbox
              id="finding-group"
              checked={filters.group === 'rule'}
              onCheckedChange={(checked) => update({ group: checked === true ? 'rule' : undefined })}
            />
            <Label htmlFor="finding-group" className="text-sm font-normal" title={tf.groupSecrets}>
              {tf.groupRuleFile}
            </Label>
          </span>
        </search>

        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2">
            <span className="text-sm font-medium">{fill(tf.selected, { count: selected.size })}</span>
            {showingOpen ? (
              <Button size="sm" variant="outline" onClick={() => setDismissing(true)}>
                {tf.dismissSelected}
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => void reopenSelected()} disabled={bulk.isPending}>
                {tf.reopenSelected}
              </Button>
            )}
            {canCreateIssues && (
              <Button size="sm" variant="outline" onClick={() => void makeIssues()} disabled={createIssues.isPending}>
                {tf.createIssues}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              {tf.clearSelection}
            </Button>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">{content}</div>

      <DismissDialog open={dismissing} onOpenChange={setDismissing} count={selected.size} kinds={selectedKinds} onSubmit={dismissSelected} />
    </div>
  );
}
