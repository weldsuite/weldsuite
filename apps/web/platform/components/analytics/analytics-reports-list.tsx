import { useState, type ReactNode } from 'react';
import { BarChart3, Copy, EllipsisVertical, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { EmptyStateIllustration, EntityList, type HeaderColumn } from '@/components/entity-list';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { formatDate } from '@/lib/utils';

export interface AnalyticsReportItem {
  id: string;
  title: string;
  description?: string | null;
  chartCount: number;
  updatedAt: string;
}

export interface AnalyticsReportFields {
  title: string;
  description: string;
}

export interface AnalyticsReportsListProps<Report extends AnalyticsReportItem> {
  reports: Report[];
  /** Base path of the reports; each one is at `<basePath>/<id>`. */
  basePath: string;
  /** Makes a report and resolves with its id. Left out when the person may not. */
  onCreate?: (fields: AnalyticsReportFields) => Promise<string | undefined>;
  onUpdate: (id: string, fields: AnalyticsReportFields) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
  /** The menu's Duplicate is off without it. */
  onDuplicate?: (id: string) => Promise<unknown>;
  /** Whether the person may change this report; everyone who sees it when left out. */
  canUpdate?: (report: Report) => boolean;
  canDelete?: (report: Report) => boolean;
  /** Something is being saved: the dialogs' buttons wait for it. */
  isSaving: boolean;
  /** What to say about a failed change; `fallback` when left out. */
  errorMessage?: (error: unknown, fallback: string) => string;
  /** The module's own example title and empty text. */
  titlePlaceholder?: string;
  emptyDescription?: string;
  /** Passed to EntityList; the page's frame decides it (`-16` under WeldFlow's padded main). */
  stickyOffset?: number;
  /** Passed to EntityList, e.g. to centre the empty state in a project tab. */
  emptyStateClassName?: string;
  /** Shown on the left of the list's top bar, e.g. a view switch. */
  leftActionButtons?: ReactNode;
}

const NO_FIELDS: AnalyticsReportFields = { title: '', description: '' };

/**
 * The list of saved analytics reports with its create, edit and delete
 * dialogs. WeldFlow (the workspace's and every project's) and WeldInsights
 * render it, so they stay one design; the page around it owns the breadcrumbs,
 * the frame and where the reports are saved.
 */
export function AnalyticsReportsList<Report extends AnalyticsReportItem>({
  reports,
  basePath,
  onCreate,
  onUpdate,
  onDelete,
  onDuplicate,
  canUpdate = () => true,
  canDelete = () => true,
  isSaving,
  errorMessage = (_error, fallback) => fallback,
  titlePlaceholder,
  emptyDescription,
  stickyOffset,
  emptyStateClassName,
  leftActionButtons,
}: Readonly<AnalyticsReportsListProps<Report>>) {
  const { t } = useI18n();
  const tr = t.projects.analyticsReports;
  const router = useRouter();
  const [dialog, setDialog] = useState<'create' | 'edit' | 'delete' | null>(null);
  // Apart from `dialog`, so a dialog still names its report while it closes.
  const [selected, setSelected] = useState<Report | null>(null);
  const [fields, setFields] = useState(NO_FIELDS);
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const openCreate = () => {
    // The fields may still hold a report whose edit was cancelled.
    setFields(NO_FIELDS);
    setDialog('create');
  };
  const openEdit = (report: Report) => {
    setSelected(report);
    setFields({ title: report.title, description: report.description ?? '' });
    setDialog('edit');
  };
  const openDelete = (report: Report) => {
    setSelected(report);
    setDialog('delete');
  };

  const handleCreate = async () => {
    if (!onCreate || isSaving || !fields.title.trim()) return;
    try {
      const id = await onCreate(fields);
      if (!id) throw new Error('No report id');
      setDialog(null);
      setFields(NO_FIELDS);
      toast.success(tr.reportCreated);
      router.push(`${basePath}/${id}`);
    } catch (error) {
      toast.error(errorMessage(error, tr.reportCreatedFailed));
    }
  };

  const handleEdit = async () => {
    if (!selected || isSaving || !fields.title.trim()) return;
    try {
      await onUpdate(selected.id, fields);
      setDialog(null);
      setFields(NO_FIELDS);
      toast.success(tr.reportUpdated);
    } catch (error) {
      toast.error(errorMessage(error, tr.reportUpdateFailed));
    }
  };

  const handleDelete = async () => {
    if (!selected) return;
    try {
      await onDelete(selected.id);
      setDialog(null);
      toast.success(tr.reportDeleted);
    } catch (error) {
      toast.error(errorMessage(error, tr.reportDeleteFailed));
    }
  };

  const handleDuplicate = async (report: Report) => {
    try {
      await onDuplicate?.(report.id);
      toast.success(tr.reportCreated);
    } catch (error) {
      toast.error(errorMessage(error, tr.reportCreatedFailed));
    }
  };

  const headerColumns: HeaderColumn[] = [
    { id: 'title', header: tr.titleLabel, width: 'min-w-[200px] flex-1' },
    { id: 'description', header: tr.descriptionLabel, width: 'min-w-[200px] flex-1' },
    { id: 'charts', header: tr.chartsLabel, width: 'w-[100px]' },
    { id: 'updated', header: tr.updated, width: 'w-[120px]' },
  ];

  const renderActions = (report: Report) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={tr.reportActions}
          className="h-8 w-8 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 data-[state=open]:bg-accent"
        >
          <EllipsisVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!canUpdate(report)} onClick={() => openEdit(report)}>
          <Pencil className="mr-0.5 h-4 w-4" />
          {t.projects.actions.edit}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!onDuplicate} onClick={() => void handleDuplicate(report)}>
          <Copy className="mr-0.5 h-4 w-4" />
          {t.projects.actions.duplicate}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!canDelete(report)} onClick={() => openDelete(report)} className="text-destructive">
          <Trash2 className="mr-0.5 h-4 w-4 text-red-600 dark:text-red-400" />
          {t.projects.actions.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const renderRow = (report: Report) => (
    <div
      key={report.id}
      className="relative flex items-center gap-4 px-4 py-3 hover:bg-gray-50 dark:hover:bg-secondary/50 border-b border-gray-200/70 dark:border-border group"
    >
      <div className="min-w-[200px] flex-1 flex items-center gap-2">
        {/* The link lies over the whole row; the title is above it, so only pointing at the title underlines it. */}
        <Link
          href={`${basePath}/${report.id}`}
          className="flex min-w-0 text-sm font-medium text-foreground outline-hidden after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary"
        >
          <span className="relative z-10 truncate hover:underline">{report.title}</span>
        </Link>
      </div>
      <div className="min-w-[200px] flex-1">
        <span className="block text-sm text-gray-600 dark:text-muted-foreground truncate">{report.description || tr.noDescription}</span>
      </div>
      <div className="w-[100px]">
        <span className="text-sm text-gray-600 dark:text-muted-foreground tabular-nums">{report.chartCount}</span>
      </div>
      <div className="w-[120px]">
        <span className="text-sm tabular-nums">{formatDate(report.updatedAt)}</span>
      </div>
      <div className="relative z-10 w-[40px] flex justify-end">
        {renderActions(report)}
      </div>
    </div>
  );

  /** The same two fields for a new report and one that is edited. */
  const renderFields = (submit: () => Promise<void>) => (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="report-title">{tr.titleLabel}</Label>
        <Input
          id="report-title"
          placeholder={titlePlaceholder ?? tr.titlePlaceholder}
          value={fields.title}
          maxLength={255}
          onChange={(e) => setFields({ ...fields, title: e.target.value })}
          // Enter saves the report, as the button does.
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void submit();
          }}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="report-description">{tr.descriptionLabel}</Label>
        <Textarea
          id="report-description"
          placeholder={tr.descriptionPlaceholder}
          value={fields.description}
          maxLength={2000}
          onChange={(e) => setFields({ ...fields, description: e.target.value })}
        />
      </div>
    </div>
  );

  return (
    <>
      <EntityList<Report>
        items={reports}
        isLoading={false}
        error={null}
        headerColumns={headerColumns}
        filters={[]}
        renderRow={renderRow}
        searchPlaceholder={tr.searchReports}
        searchFields={['title', 'description']}
        topBarClassName="pt-2 pb-2"
        stickyOffset={stickyOffset}
        emptyStateClassName={emptyStateClassName}
        leftActionButtons={leftActionButtons}
        createButton={onCreate && { label: tr.newReport, onClick: openCreate }}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <BarChart3 className="h-12 w-12 text-gray-300 dark:text-muted-foreground" />
            </EmptyStateIllustration>
          ),
          title: tr.noReports,
          description: emptyDescription ?? tr.noReportsDescription,
          action: onCreate && { label: tr.createFirstReport, onClick: openCreate },
        }}
      />

      <Dialog open={dialog === 'create'} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr.createReport}</DialogTitle>
          </DialogHeader>
          {renderFields(handleCreate)}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              {tr.cancel}
            </Button>
            <Button onClick={handleCreate} disabled={isSaving || !fields.title.trim()}>
              {isSaving ? tr.creating : tr.createAction}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'edit'} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr.editReport}</DialogTitle>
            <DialogDescription>{tr.editReportDescription}</DialogDescription>
          </DialogHeader>
          {renderFields(handleEdit)}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              {tr.cancel}
            </Button>
            <Button onClick={handleEdit} disabled={isSaving || !fields.title.trim()}>
              {isSaving ? tr.saving : tr.saveChanges}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'delete'} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr.deleteReport}</DialogTitle>
            <DialogDescription>{tr.deleteReportConfirm.replace('{title}', selected?.title ?? '')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              {tr.cancel}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={isSaving}>
              {isSaving ? tr.deleting : tr.deleteAction}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
