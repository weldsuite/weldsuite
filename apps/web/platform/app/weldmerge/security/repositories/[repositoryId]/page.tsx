import { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, PackageSearch } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { Label } from '@weldsuite/ui/components/label';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { MergeDependenciesSkeleton, MergeRowsSkeleton } from '@/app/weldmerge/skeletons';
import { DetailHeader } from '@weldsuite/ui/components/page-layout';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { useCan } from '@weldsuite/permissions/react';
import type { MergeDependency } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import {
  useExportMergeSecurity,
  useMergeDependencies,
  useMergeSecurityOverview,
  type MergeSecurityExport,
} from '@/hooks/queries/use-merge-security-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useParams, useRouter, useSearchParams } from '@/lib/router';
import { fill } from '../../../lib/format';
import { SecurityGate } from '../../components/security-gate';
import { SECURITY_PATH, findingsHref } from '../../lib/security';

const SCOPES = ['runtime', 'development', 'unknown'] as const;

/** A repository's dependency inventory from its last full scan, with licences and SBOM and VEX export. */
export default function WeldMergeDependenciesPage() {
  return (
    <SecurityGate>
      <Dependencies />
    </SecurityGate>
  );
}

function Dependencies() {
  const { t } = useI18n();
  const tm = t.weldmerge;
  const ts = tm.security;
  const td = ts.dependencies;
  const router = useRouter();
  const search = useSearchParams();
  const { repositoryId } = useParams() as { repositoryId: string };
  const canRead = useCan('merge_security:read');

  const ecosystem = search.get('ecosystem') || undefined;
  const scope = search.get('scope') || undefined;
  const direct = search.get('direct') === 'true' ? true : undefined;
  const q = search.get('q')?.trim() || undefined;

  const overview = useMergeSecurityOverview(undefined);
  const dependencies = useMergeDependencies(repositoryId, { q, ecosystem, scope, direct, limit: 100 });
  const exporter = useExportMergeSecurity();

  const repository = overview.data?.repositories.find((row) => row.repository.id === repositoryId)?.repository;

  const setParams = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const merged: Record<string, string | undefined> = { ecosystem, scope, direct: direct ? 'true' : undefined, q, ...patch };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    const query = next.toString();
    const path = `/weldmerge/security/repositories/${repositoryId}`;
    router.replace(query ? `${path}?${query}` : path);
  };

  const [text, setText] = useState(q ?? '');
  const debounced = useDebounce(text.trim(), 300);
  useEffect(() => setText(q ?? ''), [q]);
  useEffect(() => {
    if (debounced !== (q ?? '')) setParams({ q: debounced || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a pause in typing moves the URL
  }, [debounced]);

  const loaded = dependencies.data?.dependencies;
  const rows = useMemo(() => loaded ?? [], [loaded]);
  const ecosystems = useMemo(
    () => [...new Set(rows.map((row) => row.ecosystem))].sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  const runExport = (what: MergeSecurityExport) => {
    if (!repository) return;
    exporter.mutate(
      { repositoryId, repositoryName: repository.fullName, export: what },
      { onSuccess: () => toast.success(td.exported), onError: () => toast.error(td.exportFailed) },
    );
  };

  const columns: ListTableColumn<MergeDependency>[] = [
    {
      id: 'name',
      header: td.columns.name,
      className: 'flex-1 min-w-[12rem]',
      cell: (row) => (
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{row.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {row.manifestPath}
            {row.fromRange && ` · ${td.fromRange}`}
          </div>
        </div>
      ),
    },
    {
      id: 'version',
      header: td.columns.version,
      width: 'w-[8rem]',
      cell: (row) => <span className="truncate font-mono text-xs">{row.version}</span>,
    },
    {
      id: 'ecosystem',
      header: td.columns.ecosystem,
      width: 'w-[7rem]',
      className: 'hidden md:flex',
      cell: (row) => <span className="truncate text-sm text-muted-foreground">{row.ecosystem}</span>,
    },
    {
      id: 'scope',
      header: td.columns.scope,
      width: 'w-[8rem]',
      className: 'hidden lg:flex',
      cell: (row) => (
        <span className="truncate text-sm text-muted-foreground">
          {ts.scope[row.scope as keyof typeof ts.scope] ?? row.scope}
          {' · '}
          {row.direct === false ? td.transitive : td.direct}
        </span>
      ),
    },
    {
      id: 'licence',
      header: td.columns.licence,
      width: 'w-[10rem]',
      className: 'hidden sm:flex',
      cell: (row) => (
        <span className="truncate text-sm">{row.licences.length > 0 ? row.licences.join(', ') : <span className="text-muted-foreground">{td.licenceUnknown}</span>}</span>
      ),
    },
    {
      id: 'findings',
      header: td.columns.findings,
      width: 'w-[8rem]',
      align: 'right',
      cell: (row) =>
        row.openFindings > 0 ? (
          <Link
            href={findingsHref({ repositoryId, q: row.name })}
            className="inline-flex"
            onClick={(event) => event.stopPropagation()}
          >
            <SoftBadge tone="warning">{row.openFindings}</SoftBadge>
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground">0</span>
        ),
    },
  ];

  if (overview.isLoading) return <MergeDependenciesSkeleton />;
  if (overview.isSuccess && !repository) {
    return (
      <div className="p-6">
        <EmptyState icon={PackageSearch} title={td.notFound} description={td.notScanned} />
      </div>
    );
  }

  let content;
  if (dependencies.isLoading) content = <MergeRowsSkeleton dense avatar={false} />;
  else if (dependencies.isError) content = <ErrorState message={ts.loadFailed} retryLabel={tm.retry} onRetry={() => void dependencies.refetch()} />;
  else {
    const filtered = Boolean(q || ecosystem || scope || direct);
    content = (
      <>
        <ListTable
          columns={columns}
          data={rows}
          rowKey={(row) => row.id}
          rowLabel={(row) => `${row.name} ${row.version}`}
          dense
          emptyState={{
            icon: <PackageSearch className="size-8 text-muted-foreground/60" />,
            title: filtered ? td.emptyFiltered : td.empty,
            description: td.emptyHint,
          }}
        />
        {dependencies.hasNextPage && (
          <div className="flex justify-center p-4">
            <Button variant="outline" size="sm" onClick={() => void dependencies.fetchNextPage()} disabled={dependencies.isFetchingNextPage}>
              {td.loadMore}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 px-4 pt-3">
        <DetailHeader
          onBack={() => router.push(SECURITY_PATH)}
          backLabel={td.back}
          title={td.title}
          subtitle={repository ? fill(td.description, { repository: repository.fullName }) : undefined}
          actions={
            canRead && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" disabled={exporter.isPending || !repository}>
                    {exporter.isPending ? <Loader2 className="animate-spin" /> : <Download />}
                    {td.export}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => runExport({ kind: 'sbom', format: 'cyclonedx' })}>{td.exportSbomCyclonedx}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => runExport({ kind: 'sbom', format: 'spdx' })}>{td.exportSbomSpdx}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => runExport({ kind: 'vex' })}>{td.exportVex}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          }
        />
        <search className="flex flex-wrap items-center gap-2">
          <SearchInput
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={td.searchPlaceholder}
            aria-label={td.filters.search}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full sm:w-72"
          />
          <FilterSelect
            value={ecosystem}
            onChange={(value) => setParams({ ecosystem: value })}
            options={ecosystems.map((value) => ({ value, label: value }))}
            allLabel={td.filters.allEcosystems}
            ariaLabel={td.filters.ecosystem}
          />
          <FilterSelect
            value={scope}
            onChange={(value) => setParams({ scope: value })}
            options={SCOPES.map((value) => ({ value, label: ts.scope[value] }))}
            allLabel={td.filters.allScopes}
            ariaLabel={td.filters.scope}
          />
          <span className="flex items-center gap-2">
            <Checkbox id="dependency-direct" checked={direct === true} onCheckedChange={(checked) => setParams({ direct: checked === true ? 'true' : undefined })} />
            <Label htmlFor="dependency-direct" className="text-sm font-normal">
              {td.filters.direct}
            </Label>
          </span>
        </search>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{content}</div>
    </div>
  );
}
