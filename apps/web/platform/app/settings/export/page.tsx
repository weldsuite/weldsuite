import { useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client';
import { isWorkspaceExportActive, type WorkspaceExport, type WorkspaceExportStatus } from '@weldsuite/app-api-client/schemas/workspace-exports';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { useCurrentMember } from '@/hooks/use-current-member';
import {
  useCreateWorkspaceExport,
  useDeleteWorkspaceExport,
  useWorkspaceExportDownloadLink,
  useWorkspaceExports,
} from '@/hooks/queries/use-workspace-export-queries';
import { getAppApiUrl } from '@/lib/api/public-env';
import { useI18n } from '@/lib/i18n/provider';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { exportDownloadUrl, formatBytes } from './format';
import { SettingsExportSkeleton, SettingsExportTableSkeleton } from '../skeletons';

const HELP_URL = 'https://help.weldsuite.eu/settings/data-export';

const STATUS_TONE: Record<WorkspaceExportStatus, SoftTone> = {
  pending: 'neutral',
  running: 'warning',
  ready: 'success',
  failed: 'danger',
  expired: 'neutral',
};

const STATUSES = Object.keys(STATUS_TONE) as WorkspaceExportStatus[];

/** Settings > Data export: the owner's complete, open-format copy of the workspace. */
export default function ExportSettingsPage() {
  const { t } = useI18n();
  const ts = t.settings.export;
  const { data: member, isLoading: memberLoading, isError: memberError, refetch: refetchMember } = useCurrentMember();
  const isOwner = member?.role === 'OWNER';

  const header = (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
      <p className="text-muted-foreground">
        {ts.description}{' '}
        <a
          href={HELP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-foreground underline underline-offset-2 hover:no-underline"
        >
          {ts.helpLink}
        </a>
      </p>
    </div>
  );

  if (memberLoading) return <SettingsExportSkeleton />;

  if (memberError) {
    return (
      <div className="space-y-8">
        {header}
        <ErrorState message={ts.list.loadFailed} onRetry={() => void refetchMember()} />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {header}
      {/* What an export holds is in the guide the header links to; the start
          dialog repeats what matters before you start one. */}
      {isOwner ? <ExportList /> : <InfoBanner variant="info">{ts.ownerOnly}</InfoBanner>}
    </div>
  );
}

/** Whether an export passes one Status filter ("is" or "is not" a status). */
function matchesFilter(item: WorkspaceExport, filter: ActiveFilter): boolean {
  if (filter.field !== 'status' || !filter.value) return true;
  const same = item.status === filter.value;
  return filter.operator === 'is not' ? !same : same;
}

function ExportList() {
  const { t, format } = useI18n();
  const ts = t.settings.export;
  const { intlLocale, formatMedium } = useDateLocale();
  const { data: exports, isLoading, isError, refetch } = useWorkspaceExports();
  const create = useCreateWorkspaceExport();
  const downloadLink = useWorkspaceExportDownloadLink();
  const remove = useDeleteWorkspaceExport();
  const [startOpen, setStartOpen] = useState(false);
  const [deleting, setDeleting] = useState<WorkspaceExport | null>(null);
  const [search, setSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);

  const items = exports ?? [];
  const building = items.some((item) => isWorkspaceExportActive(item.status));
  const canStart = !building && !create.isPending;

  // The search matches who asked for the export.
  const query = search.trim().toLowerCase();
  const rows = items.filter(
    (item) =>
      activeFilters.every((filter) => matchesFilter(item, filter)) &&
      (!query || (item.requestedByName ?? ts.unknownUser).toLowerCase().includes(query)),
  );
  const narrowed = query !== '' || activeFilters.some((filter) => filter.value);

  const filterConfigs: FilterConfig[] = [
    {
      field: 'status',
      label: ts.columns.status,
      filterType: 'select',
      options: STATUSES.map((status) => ({ value: status, label: ts.status[status] })),
    },
  ];

  const dateTime = (value: string | null) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  };

  const start = async () => {
    try {
      await create.mutateAsync();
      toast.success(ts.start.started);
    } catch (error) {
      toast.error(isApiError(error) && error.status === 409 ? ts.start.alreadyRunning : ts.start.failed);
    } finally {
      setStartOpen(false);
    }
  };

  const download = async (item: WorkspaceExport) => {
    try {
      const link = await downloadLink.mutateAsync(item.id);
      const url = exportDownloadUrl(link.path, getAppApiUrl());
      if (!url) throw new Error('Unexpected download path');
      // The server answers with an attachment and streams the ZIP, so the
      // browser downloads it itself; it is never read into memory here.
      window.location.assign(url);
      toast.success(ts.actions.downloadStarted);
    } catch (error) {
      toast.error(downloadError(error));
    }
  };

  const downloadError = (error: unknown) => {
    const status = isApiError(error) ? error.status : null;
    if (status === 409) return ts.actions.notReady;
    if (status === 410) return ts.actions.gone;
    return ts.actions.downloadFailed;
  };

  const expiry = (item: WorkspaceExport) => {
    if (!item.expiresAt) return '';
    // A ready export is deleted at that moment; an expired one only shows the day.
    return item.status === 'ready' ? dateTime(item.expiresAt) : formatMedium(item.expiresAt);
  };

  // What a built export holds, shown when hovering its size.
  const contents = (item: WorkspaceExport) => {
    if (item.tables === null || item.rows === null || item.files === null) return undefined;
    return format(ts.contents, {
      tables: item.tables.toLocaleString(intlLocale),
      rows: item.rows.toLocaleString(intlLocale),
      files: item.files.toLocaleString(intlLocale),
    });
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success(ts.delete.deleted);
    } catch {
      toast.error(ts.delete.failed);
    } finally {
      setDeleting(null);
    }
  };

  const columns: ListTableColumn<WorkspaceExport>[] = [
    {
      id: 'requested',
      header: ts.columns.requestedAt,
      width: 'min-w-[130px] flex-1',
      cell: (item) => (
        <div className="min-w-0">
          <p className="text-sm font-medium tabular-nums">{dateTime(item.createdAt)}</p>
          <p className="truncate text-xs text-muted-foreground">{item.requestedByName ?? ts.unknownUser}</p>
          {/* The Expires column, on a table too narrow for it (a phone). */}
          {item.expiresAt && (
            <p className="text-xs text-muted-foreground tabular-nums @lg:hidden">
              {ts.columns.expires}: {expiry(item)}
            </p>
          )}
          {item.status === 'failed' && <p className="text-xs text-destructive">{ts.failedHint}</p>}
        </div>
      ),
    },
    {
      id: 'status',
      header: ts.columns.status,
      width: 'w-[112px]',
      cell: (item) => <SoftBadge tone={STATUS_TONE[item.status]}>{ts.status[item.status]}</SoftBadge>,
    },
    {
      id: 'size',
      header: ts.columns.size,
      width: 'w-[72px]',
      className: 'hidden @md:flex',
      cell: (item) =>
        item.bytes === null ? null : (
          <span className="whitespace-nowrap text-sm tabular-nums" title={contents(item)}>
            {formatBytes(item.bytes, intlLocale)}
          </span>
        ),
    },
    {
      id: 'expires',
      header: ts.columns.expires,
      width: 'w-[160px]',
      className: 'hidden @lg:flex',
      // Wraps after the date: the time would run under the row's menu button.
      cell: (item) => <span className="min-w-0 text-sm tabular-nums">{expiry(item)}</span>,
    },
  ];

  const actions: ListTableAction<WorkspaceExport>[] = [
    {
      id: 'download',
      label: ts.actions.download,
      icon: Download,
      hidden: (item) => item.status !== 'ready',
      disabled: () => downloadLink.isPending,
      onClick: (item) => void download(item),
    },
    {
      // The server refuses to delete an export it is still building.
      id: 'delete',
      label: ts.actions.delete,
      icon: Trash2,
      variant: 'destructive',
      hidden: (item) => isWorkspaceExportActive(item.status),
      onClick: (item) => setDeleting(item),
    },
  ];

  // An empty list stays a quiet table: one muted line under the column headers.
  const emptyMessage = (
    <span className="text-sm">{narrowed ? ts.list.noMatchTitle : ts.list.emptyTitle}</span>
  );

  let content;
  if (isLoading) {
    content = <SettingsExportTableSkeleton />;
  } else if (isError) {
    content = <ErrorState message={ts.list.loadFailed} onRetry={() => void refetch()} />;
  } else {
    content = (
      <ListTable
        columns={columns}
        data={rows}
        // Framed like the other settings lists, and kept as a table (frame and
        // column headers) with one line inside when there is nothing to list.
        // The last row's divider would double the bottom edge, so it goes.
        className="@container overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
        rowKey={(item) => item.id}
        actions={actions}
        emptyMessage={emptyMessage}
        headerWhenEmpty
      />
    );
  }

  return (
    <div className="space-y-3">
      {/* Toolbar right above the list, as on the other settings lists: the
          Filter button on the left, search and the export button on the right. */}
      <div className="flex items-center justify-between gap-2">
        <FilterPills filters={activeFilters} filterConfigs={filterConfigs} maxFilters={1} onFiltersChange={setActiveFilters} />
        <div className="flex items-center gap-2">
          <ExpandingSearchInput value={search} onChange={setSearch} placeholder={ts.list.searchPlaceholder} />
          <Button size="sm" onClick={() => setStartOpen(true)} disabled={!canStart}>
            <Plus />
            {ts.start.button}
          </Button>
        </div>
      </div>
      {content}

      <ConfirmDialog
        open={startOpen}
        onOpenChange={setStartOpen}
        title={ts.start.dialogTitle}
        description={
          <span className="block space-y-2">
            <span className="block">{ts.start.dialogDescription}</span>
            <span className="block font-medium text-foreground">{ts.start.dialogEveryone}</span>
            <span className="block">{ts.start.dialogWhen}</span>
          </span>
        }
        confirmLabel={ts.start.confirm}
        onConfirm={start}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={ts.delete.title}
        description={ts.delete.description}
        confirmLabel={ts.delete.confirm}
        variant="destructive"
        onConfirm={confirmDelete}
      />
    </div>
  );
}
