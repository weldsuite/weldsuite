
import { useState, useMemo, useCallback } from 'react';
import { useRouter } from '@/lib/router';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import { EllipsisVertical, Copy, Trash2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { toast } from 'sonner';
import { useCreateAnalyticsReport, useDeleteAnalyticsReport, useDuplicateAnalyticsReport, type AnalyticsReport } from '@/hooks/queries/use-helpdesk-queries';
import { EntityList, EmptyStateIllustration, type HeaderColumn, type RowHandlers } from '@/components/entity-list';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@/lib/i18n/plural';
import { reportErrorMessage } from '../lib/report-errors';

interface AnalyticsListClientProps {
  reports: AnalyticsReport[];
}

export function AnalyticsListClient({ reports }: Readonly<AnalyticsListClientProps>) {
  const router = useRouter();
  const { t } = useI18n();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [newReportTitle, setNewReportTitle] = useState('');
  const [newReportDescription, setNewReportDescription] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AnalyticsReport | null>(null);

  const createReportMutation = useCreateAnalyticsReport();
  const deleteReportMutation = useDeleteAnalyticsReport();
  const duplicateReportMutation = useDuplicateAnalyticsReport();

  useBreadcrumbs([
    { label: t.helpdesk.title, href: '/welddesk' },
    { label: t.helpdesk.reports.title, href: '/welddesk/reports' },
    { label: t.helpdesk.reports.customTitle },
  ]);

  const openCreateDialog = () => {
    setNewReportTitle('');
    setNewReportDescription('');
    setCreateDialogOpen(true);
  };

  const showError = (error: unknown, failed: string) =>
    toast.error(reportErrorMessage(error, failed, t.helpdesk.analyticsReports.changesNotAllowed));

  const handleCreateReport = () => {
    const title = newReportTitle.trim();
    if (!title || createReportMutation.isPending) return;

    createReportMutation.mutate(
      { title, description: newReportDescription.trim() },
      {
        onSuccess: ({ data }) => {
          setCreateDialogOpen(false);
          if (data) router.push(`/welddesk/reports/custom/${data.id}`);
        },
        onError: (error) => showError(error, t.helpdesk.analyticsReports.failedToCreateReport),
      }
    );
  };

  // The row menu only asks; the report goes once the dialog is confirmed.
  const askDeleteReport = (reportId: string) => {
    setDeleteTarget(reports.find((r) => r.id === reportId) ?? null);
  };

  const handleDeleteReport = () => {
    if (!deleteTarget) return;
    deleteReportMutation.mutate(deleteTarget.id, {
      onSuccess: () => {
        setDeleteTarget(null);
        toast.success(t.helpdesk.analyticsReports.reportDeleted);
      },
      onError: (error) => showError(error, t.helpdesk.analyticsReports.failedToDeleteReport),
    });
  };

  const handleDuplicateReport = (item: AnalyticsReport) => {
    duplicateReportMutation.mutate(item.id, {
      onSuccess: () => toast.success(t.helpdesk.analyticsReports.reportDuplicated),
      onError: (error) => showError(error, t.helpdesk.analyticsReports.failedToDuplicateReport),
    });
  };

  const formatDate = (date: Date) => {
    return new Date(date).toLocaleDateString(getIntlLocale(getLocale()), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'name', header: t.helpdesk.analyticsReports.name, width: 'w-[400px]' },
    { id: 'description', header: t.helpdesk.analyticsReports.description, width: 'flex-1 min-w-[180px]' },
    { id: 'charts', header: t.helpdesk.analyticsReports.chartsLabel, width: 'w-[120px]' },
    { id: 'created', header: t.helpdesk.analyticsReports.created, width: 'w-[150px]' },
    { id: 'modified', header: t.helpdesk.analyticsReports.lastModified, width: 'w-[150px]' },
  ], [t]);

  const renderRow = useCallback((report: AnalyticsReport, handlers: RowHandlers<AnalyticsReport>) => {
    return (
      <div
        key={report.id}
        className="relative flex items-center gap-4 px-4 py-3 hover:bg-gray-50 dark:hover:bg-secondary/50 border-b border-gray-200/70 dark:border-border group"
      >
        {/* Name */}
        <div className="min-w-0 flex-1 md:w-[400px] md:flex-none @max-md/list:w-auto @max-md/list:flex-1">
          <p className="text-sm font-medium text-gray-900 dark:text-foreground truncate">{report.title}</p>
          {/* On a phone there are no columns: the details go under the name. */}
          <div className="mt-0.5 text-xs text-muted-foreground md:hidden @max-md/list:block">
            {report.description && <p className="truncate">{report.description}</p>}
            <p className="truncate tabular-nums">
              {plural(report.chartCount, t.helpdesk.analyticsReports.chartCountForms, getLocale())} · {formatDate(report.updatedAt)}
            </p>
          </div>
        </div>

        {/* Description */}
        <div className="hidden md:block @max-md/list:hidden flex-1 min-w-[180px]">
          <p className="text-sm text-muted-foreground truncate">{report.description || '—'}</p>
        </div>

        {/* Charts */}
        <div className="hidden md:block @max-md/list:hidden w-[120px]">
          <span className="text-sm text-muted-foreground">
            {plural(report.chartCount, t.helpdesk.analyticsReports.chartCountForms, getLocale())}
          </span>
        </div>

        {/* Created */}
        <div className="hidden md:block @max-md/list:hidden w-[150px]">
          <span className="text-sm tabular-nums">{formatDate(report.createdAt)}</span>
        </div>

        {/* Last Modified */}
        <div className="hidden md:block @max-md/list:hidden w-[150px]">
          <span className="text-sm tabular-nums">{formatDate(report.updatedAt)}</span>
        </div>

        <button
          type="button"
          aria-label={report.title}
          onClick={() => router.push(`/welddesk/reports/custom/${report.id}`)}
          data-row-overlay=""
          className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
        {/* Actions */}
        <div className="relative z-10 w-[40px] flex justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0 opacity-0 max-md:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 data-[state=open]:bg-accent">
                <EllipsisVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handlers.onDuplicate(report)}>
                <Copy className="h-4 w-4 mr-0.5" />
                {t.helpdesk.analyticsReports.duplicate}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => handlers.onDelete(report.id)}
                className="text-red-600 hover:!bg-red-50 hover:!text-red-600 dark:text-red-400 dark:hover:!bg-red-950 dark:hover:!text-red-400"
              >
                <Trash2 className="h-4 w-4 mr-0.5 text-red-500" />
                {t.helpdesk.analyticsReports.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  }, [router, t]);

  return (
    <>
      <EntityList<AnalyticsReport>
        items={reports}
        isLoading={false}
        error={null}
        headerColumns={headerColumns}
        filters={[]}
        renderRow={renderRow}
        searchPlaceholder={t.helpdesk.analyticsReports.searchReports}
        searchFields={['title', 'description']}
        onDeleteItem={askDeleteReport}
        onDuplicateItem={handleDuplicateReport}
        createButton={{
          label: t.helpdesk.analyticsReports.newReport,
          onClick: openCreateDialog,
        }}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <svg width="120" height="140" viewBox="0 0 120 140" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ transform: 'perspective(600px) rotateY(-6deg) rotateX(4deg)' }}>
                <rect x="16" y="22" width="80" height="100" rx="6" className="fill-white dark:fill-white/[0.03]" />
                <rect x="16" y="22" width="80" height="100" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
                {/* Chart bars */}
                <rect x="32" y="90" width="12" height="20" rx="2" className="fill-gray-200 dark:fill-white/20" />
                <rect x="50" y="75" width="12" height="35" rx="2" className="fill-gray-200 dark:fill-white/20" />
                <rect x="68" y="62" width="12" height="48" rx="2" className="fill-gray-200 dark:fill-white/20" />
                {/* Title lines */}
                <rect x="28" y="32" width="40" height="4" rx="2" className="fill-gray-200 dark:fill-white/15" />
                <rect x="28" y="40" width="28" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/15" opacity="0.5" />
              </svg>
            </EmptyStateIllustration>
          ),
          title: t.helpdesk.analyticsReports.noReportsYet,
          description: t.helpdesk.analyticsReports.createFirstReport,
          action: {
            label: t.helpdesk.analyticsReports.newReport,
            onClick: openCreateDialog,
          },
        }}
        noResultsState={{
          title: t.helpdesk.analyticsReports.noReportsFound,
          description: t.helpdesk.analyticsReports.noReportsMatchSearch,
        }}
      />

      {/* Create Report Dialog */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{t.helpdesk.analyticsReports.createNewReport}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="report-title">{t.helpdesk.analyticsReports.reportTitle}</Label>
              <Input
                id="report-title"
                placeholder={t.helpdesk.analyticsReports.reportTitlePlaceholder}
                value={newReportTitle}
                onChange={(e) => setNewReportTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateReport()}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="report-description">{t.helpdesk.analyticsReports.reportDescription}</Label>
              <Input
                id="report-description"
                placeholder={t.helpdesk.analyticsReports.reportDescriptionPlaceholder}
                value={newReportDescription}
                onChange={(e) => setNewReportDescription(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateReport()}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>
              {t.helpdesk.analyticsReports.cancel}
            </Button>
            <Button onClick={handleCreateReport} disabled={!newReportTitle.trim() || createReportMutation.isPending}>
              {createReportMutation.isPending ? t.helpdesk.analyticsReports.creating : t.helpdesk.analyticsReports.createReport}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => !next && setDeleteTarget(null)}
        title={t.helpdesk.analyticsReports.deleteReportTitle}
        description={t.helpdesk.analyticsReports.deleteReportDescription.replace('{title}', deleteTarget?.title ?? '')}
        confirmLabel={t.helpdesk.analyticsReports.delete}
        variant="destructive"
        loading={deleteReportMutation.isPending}
        onConfirm={handleDeleteReport}
      />
    </>
  );
}
