/**
 * Raw data export of the current project, the "Data export" tab of the
 * WeldPanel settings (`/settings/apps/weldpanel?tab=exports`, the link the
 * "export failing" email carries). Needs `panel_projects:manage`, like the
 * settings page itself.
 */

import { useState, type ReactNode } from 'react';
import { DatabaseZap, History, Pause, Pencil, Play, Plug, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { PanelExportDto, PanelExportStatus, PanelExportRunStatus } from '@weldsuite/app-api-client/schemas/weldpanel-monitor';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import {
  useDeleteWeldPanelExport,
  usePauseWeldPanelExport,
  useTestWeldPanelExport,
  useWeldPanelExportRuns,
  useWeldPanelExports,
} from '@/hooks/queries/use-weldpanel-collab-queries';
import { useI18n } from '@/lib/i18n/provider';
import { formatBytes } from '../lib/export-providers';
import { formatDateTime, formatNumber } from '../lib/format';
import { useCurrentProject } from '../lib/use-current-project';
import { ExportFormDialog } from './export-form-dialog';

const STATUS_TONES: Record<PanelExportStatus, SoftTone> = {
  active: 'success',
  paused: 'neutral',
  failing: 'danger',
};
const RUN_TONES: Record<PanelExportRunStatus, SoftTone> = {
  running: 'neutral',
  succeeded: 'success',
  failed: 'danger',
};

function RunsDialog({ exportItem, onClose }: Readonly<{ exportItem: PanelExportDto | null; onClose: () => void }>) {
  const { t, language, format } = useI18n();
  const tr = t.weldpanel.collab.exports.runs;
  const te = t.weldpanel.collab.exports;
  const { data: runs, isLoading, isError, refetch } = useWeldPanelExportRuns(exportItem?.id ?? '', exportItem !== null);
  return (
    <Dialog open={exportItem !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{format(tr.title, { name: exportItem?.name ?? '' })}</DialogTitle>
          <DialogDescription>{tr.description}</DialogDescription>
        </DialogHeader>
        {isLoading && <Skeleton className="h-32 w-full" />}
        {isError && <ErrorState message={tr.loadFailed} onRetry={() => void refetch()} retryLabel={t.weldpanel.retry} />}
        {!isLoading && !isError && (runs ?? []).length === 0 && <p className="text-sm text-muted-foreground">{tr.empty}</p>}
        {runs && runs.length > 0 && (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr.columns.table}</TableHead>
                  <TableHead>{tr.columns.window}</TableHead>
                  <TableHead>{tr.columns.status}</TableHead>
                  <TableHead className="text-right">{tr.columns.rows}</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">{tr.columns.size}</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">{tr.columns.files}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell>{te.tables[run.table]}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatDateTime(run.windowFrom, language)} – {formatDateTime(run.windowTo, language)}
                    </TableCell>
                    <TableCell>
                      <SoftBadge tone={RUN_TONES[run.status]}>{tr.statuses[run.status]}</SoftBadge>
                      {run.error && (
                        <p className="mt-1 max-w-64 truncate text-xs text-destructive" title={run.error}>
                          {run.error}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(run.rows, language)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatBytes(run.bytes, language)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatNumber(run.files, language)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ProjectExports({ projectId }: Readonly<{ projectId: string }>) {
  const { t, language, format } = useI18n();
  const te = t.weldpanel.collab.exports;
  const tc = t.weldpanel.analytics.common;
  const { data: exportsList, isLoading, isError, refetch } = useWeldPanelExports(projectId);
  const remove = useDeleteWeldPanelExport();
  const pause = usePauseWeldPanelExport();
  const test = useTestWeldPanelExport();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<PanelExportDto | null>(null);
  const [viewingRuns, setViewingRuns] = useState<PanelExportDto | null>(null);
  const [deleting, setDeleting] = useState<PanelExportDto | null>(null);

  async function togglePause(item: PanelExportDto) {
    const paused = item.status === 'paused';
    try {
      await pause.mutateAsync({ id: item.id, pause: !paused });
      toast.success(paused ? te.resumed : te.paused);
    } catch {
      toast.error(te.failed);
    }
  }

  async function runTest(item: PanelExportDto) {
    try {
      const result = await test.mutateAsync({ exportId: item.id });
      if (result.ok && result.deleted) toast.success(te.test.ok);
      else if (result.ok || result.wrote) toast.warning(te.test.okNotDeleted);
      else toast.error(result.error ? format(te.test.failed, { error: result.error }) : te.test.failedUnknown);
    } catch {
      toast.error(te.test.failedUnknown);
    }
  }

  const columns: ListTableColumn<PanelExportDto>[] = [
    {
      id: 'name',
      header: te.columns.name,
      width: 'min-w-[140px] flex-1',
      cell: (item) => <span className="block truncate text-sm font-medium">{item.name}</span>,
    },
    {
      id: 'destination',
      header: te.columns.destination,
      width: 'hidden shrink-0 @3xl/list:block w-[220px]',
      cell: (item) => {
        const prefix = item.destination.prefix ? `/${item.destination.prefix}` : '';
        return <span className="block truncate text-sm text-muted-foreground">{`${te.providers[item.destination.provider]} · ${item.destination.bucket}${prefix}`}</span>;
      },
    },
    {
      id: 'tables',
      header: te.columns.tables,
      width: 'hidden shrink-0 @6xl/list:block w-[180px]',
      cell: (item) => <span className="block truncate text-sm text-muted-foreground">{item.tables.map((table) => te.tables[table]).join(', ')}</span>,
    },
    {
      id: 'frequency',
      header: te.columns.frequency,
      width: 'hidden shrink-0 @lg/list:block w-[100px]',
      cell: (item) => <span className="block truncate text-sm text-muted-foreground">{te.frequencies[item.frequency]}</span>,
    },
    {
      id: 'status',
      header: te.columns.status,
      width: 'w-[100px] shrink-0',
      cell: (item) => <SoftBadge tone={STATUS_TONES[item.status]}>{te.statuses[item.status]}</SoftBadge>,
    },
    {
      id: 'exportedUntil',
      header: te.columns.exportedUntil,
      width: 'hidden shrink-0 @4xl/list:block w-[150px]',
      cell: (item) => (
        <span className="block truncate whitespace-nowrap text-sm tabular-nums text-muted-foreground">{item.exportedUntil ? formatDateTime(item.exportedUntil, language) : te.notYet}</span>
      ),
    },
    {
      id: 'lastError',
      header: '',
      width: 'hidden shrink-0 @7xl/list:block w-[200px]',
      cell: (item) =>
        item.lastError ? (
          <span className="block truncate text-sm text-destructive" title={item.lastError}>
            {format(te.lastError, { error: item.lastError })}
          </span>
        ) : null,
    },
  ];

  const actions: ListTableAction<PanelExportDto>[] = [
    { id: 'edit', label: te.actions.edit, icon: Pencil, onClick: (item) => setEditing(item) },
    { id: 'test', label: te.actions.test, icon: Plug, onClick: (item) => void runTest(item) },
    { id: 'runs', label: te.actions.runs, icon: History, onClick: (item) => setViewingRuns(item) },
    { id: 'pause', label: te.actions.pause, icon: Pause, hidden: (item) => item.status === 'paused', onClick: (item) => void togglePause(item) },
    { id: 'resume', label: te.actions.resume, icon: Play, hidden: (item) => item.status !== 'paused', onClick: (item) => void togglePause(item) },
    { id: 'delete', label: te.actions.delete, icon: Trash2, variant: 'destructive', separatorAbove: true, onClick: (item) => setDeleting(item) },
  ];

  const query = search.trim().toLowerCase();
  const rows = (exportsList ?? []).filter((item) => !query || item.name.toLowerCase().includes(query));

  let list: ReactNode;
  if (isLoading && !exportsList) {
    list = <PageLoader fullScreen={false} label={t.common.labels.loading} />;
  } else if (isError) {
    list = <ErrorState message={te.loadFailed} onRetry={() => void refetch()} retryLabel={t.weldpanel.retry} />;
  } else {
    list = (
      <div className="@container/list space-y-3">
        {/* Toolbar right above the list, as on the other settings lists. */}
        <div className="flex items-center justify-end gap-2">
          <ExpandingSearchInput value={search} onChange={setSearch} placeholder={t.common.actions.search} />
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus />
            {te.newExport}
          </Button>
        </div>
        <ListTable<PanelExportDto>
          columns={columns}
          data={rows}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(item) => item.id}
          onRowClick={(item) => setEditing(item)}
          rowLabel={(item) => item.name}
          actions={actions}
          emptyMessage={<span className="text-sm">{te.emptyTitle}</span>}
          headerWhenEmpty
        />
      </div>
    );
  }

  return (
    <>
      <InfoBanner variant="warning" title={te.erasureTitle} className="mb-4">
        {te.erasureNotice}
      </InfoBanner>
      {list}

      <ExportFormDialog open={creating} onOpenChange={setCreating} projectId={projectId} />
      <ExportFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} projectId={projectId} existing={editing} />
      <RunsDialog exportItem={viewingRuns} onClose={() => setViewingRuns(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={format(te.deleteTitle, { name: deleting?.name ?? '' })}
        description={te.deleteDescription}
        confirmLabel={tc.delete}
        cancelLabel={tc.cancel}
        variant="destructive"
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await remove.mutateAsync(deleting.id);
            toast.success(te.deleted);
            setDeleting(null);
          } catch {
            toast.error(te.deleteFailed);
          }
        }}
      />
    </>
  );
}

export function ExportsView() {
  const { t } = useI18n();
  const { project, isLoading } = useCurrentProject();
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (!project) return <EmptyState icon={DatabaseZap} title={t.weldpanel.collab.exports.title} description={t.weldpanel.collab.exports.needProject} />;
  return <ProjectExports key={project.id} projectId={project.id} />;
}
