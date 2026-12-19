import { useState } from 'react';
import { Download, FileArchive, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client';
import { isWorkspaceExportActive, type WorkspaceExport, type WorkspaceExportStatus } from '@weldsuite/app-api-client/schemas/workspace-exports';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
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

  const about = (
    <section aria-labelledby="export-about" className="space-y-3 rounded-xl border p-4">
      <h2 id="export-about" className="text-base font-semibold">
        {ts.about.heading}
      </h2>
      <ul className="list-disc space-y-1.5 ps-5 text-sm text-muted-foreground">
        <li>{ts.about.data}</li>
        <li>{ts.about.files}</li>
        <li>{ts.about.encrypted}</li>
        <li>{ts.about.everyone}</li>
        <li>{ts.about.retention}</li>
        <li>{ts.about.email}</li>
      </ul>
    </section>
  );

  if (memberLoading) return <SettingsExportSkeleton />;

  if (memberError) {
    return (
      <div className="max-w-4xl space-y-6">
        {header}
        <ErrorState message={ts.list.loadFailed} onRetry={() => void refetchMember()} />
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-6">
      {header}
      {about}
      {isOwner ? (
        <ExportList />
      ) : (
        <InfoBanner variant="info">{ts.ownerOnly}</InfoBanner>
      )}
    </div>
  );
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

  const items = exports ?? [];
  const building = items.some((item) => isWorkspaceExportActive(item.status));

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

  // What shows instead of the table while it loads, fails or is empty.
  const placeholder = () => {
    if (isLoading) return <SettingsExportTableSkeleton />;
    if (isError) return <ErrorState message={ts.list.loadFailed} onRetry={() => void refetch()} />;
    if (items.length === 0) {
      return <EmptyState icon={FileArchive} title={ts.list.emptyTitle} description={ts.list.emptyDescription} />;
    }
    return null;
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

  return (
    <section aria-labelledby="export-list" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="export-list" className="text-lg font-semibold">
          {ts.list.title}
        </h2>
        <Button onClick={() => setStartOpen(true)} disabled={building || create.isPending}>
          <FileArchive className="mr-1 h-4 w-4" aria-hidden="true" />
          {ts.start.button}
        </Button>
      </div>

      {placeholder() ?? (
        // A named section is a region; focusable so a keyboard user can scroll the
        // table sideways on a narrow screen.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <section aria-label={ts.list.tableLabel} tabIndex={0} className="rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{ts.columns.status}</TableHead>
                <TableHead>{ts.columns.requestedBy}</TableHead>
                <TableHead>{ts.columns.requestedAt}</TableHead>
                <TableHead>{ts.columns.size}</TableHead>
                <TableHead>{ts.columns.expires}</TableHead>
                <TableHead className="text-end">{ts.columns.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="align-top">
                    <SoftBadge tone={STATUS_TONE[item.status]}>{ts.status[item.status]}</SoftBadge>
                    {item.status === 'failed' && (
                      <p className="mt-1 max-w-xs break-words text-xs text-destructive">{ts.failedHint}</p>
                    )}
                  </TableCell>
                  <TableCell className="align-top">{item.requestedByName ?? ts.unknownUser}</TableCell>
                  <TableCell className="whitespace-nowrap align-top tabular-nums">{dateTime(item.createdAt)}</TableCell>
                  <TableCell className="whitespace-nowrap align-top tabular-nums">
                    {item.bytes === null ? (
                      ''
                    ) : (
                      <>
                        {formatBytes(item.bytes, intlLocale)}
                        {item.tables !== null && item.rows !== null && item.files !== null && (
                          <p className="text-xs text-muted-foreground">
                            {format(ts.contents, {
                              tables: item.tables.toLocaleString(intlLocale),
                              rows: item.rows.toLocaleString(intlLocale),
                              files: item.files.toLocaleString(intlLocale),
                            })}
                          </p>
                        )}
                      </>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap align-top tabular-nums">
                    {expiry(item)}
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="flex items-center justify-end gap-1">
                      {item.status === 'ready' && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void download(item)}
                          disabled={downloadLink.isPending}
                        >
                          <Download className="mr-1 h-4 w-4" aria-hidden="true" />
                          {ts.actions.download}
                        </Button>
                      )}
                      {/* The server refuses to delete an export it is still building. */}
                      {!isWorkspaceExportActive(item.status) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          aria-label={ts.actions.delete}
                          title={ts.actions.delete}
                          onClick={() => setDeleting(item)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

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
    </section>
  );
}
