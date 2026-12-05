import { useObjectPanelUrlSyncHere } from '@/components/object-panel';
import { useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeft, Download, ExternalLink, FileX, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import {
  useCalculateTaxReturn,
  useDeleteTaxReturn,
  usePreFileCheck,
  useReviewTaxReturn,
  useReturnExceptions,
  useTaxReturn,
} from '@/hooks/queries/use-weldbooks-sales-tax-center-queries';
import { downloadBlob } from '@/lib/weldbooks/download';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import {
  EDITABLE_RETURN_STATUSES,
  FILED_RETURN_STATUSES,
  isSalesTaxRequestError,
  salesTaxCenterApi,
  type TaxReturnDetail,
} from '@/lib/api/domains/weldbooks-sales-tax-center';
import { ReturnStatusBadge } from '../../shared/badges';
import { EmptyState, ErrorState } from '../../shared/query-states';
import { SalesTaxGate } from '../../shared/sales-tax-frame';
import { daysUntil, dueCountdown, dueTone, fill } from '../../shared/text';
import { AdjustmentsCard } from '../components/adjustments-card';
import { DocumentsCard } from '../components/documents-card';
import { ExceptionsCard } from '../components/exceptions-card';
import { FileReturnDialog } from '../components/file-return-dialog';
import { LiabilityCheckCard } from '../components/liability-check-card';
import { PaymentDialog } from '../components/payment-dialog';
import { PreFileCheckCard } from '../components/pre-file-check-card';
import { AmendmentsCard, FilingCard, NotesCard } from '../components/return-info-cards';
import { ReturnStepper } from '../components/return-stepper';
import { WorksheetCard } from '../components/worksheet-card';

type ReturnTab = 'worksheet' | 'documents' | 'checks' | 'exceptions';

/** The next step of the return, when this person may take it. */
type PrimaryAction = 'calculate' | 'review' | 'file' | 'pay';

function primaryAction(status: string, canUpdate: boolean, canFile: boolean): PrimaryAction | null {
  if (status === 'open') return canUpdate ? 'calculate' : null;
  if (status === 'calculated') return canUpdate ? 'review' : null;
  if (status === 'reviewed') return canFile ? 'file' : null;
  if (status === 'filed') return canFile ? 'pay' : null;
  return null;
}

function ReturnSkeleton() {
  const { t } = useI18n();
  return (
    <div className="space-y-4" role="status" aria-label={t.weldbooksUs.salesTax.center.common.loading}>
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-6 w-96" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

/** The return did not load: it does not exist, or the request failed and can be tried again. */
function ReturnLoadFailed({ error, onRetry }: Readonly<{ error: unknown; onRetry: () => void }>) {
  const { t } = useI18n();
  const tr = t.weldbooksUs.salesTax.center.returnPage;
  const notFound = isSalesTaxRequestError(error) && error.status === 404;
  if (!notFound) return <ErrorState error={error} onRetry={onRetry} />;
  return (
    <EmptyState
      icon={FileX}
      title={tr.notFoundTitle}
      description={tr.notFoundDescription}
      action={
        <Button asChild variant="outline">
          <Link to="/weldbooks/sales-tax/returns">{tr.back}</Link>
        </Button>
      }
    />
  );
}

/** The due date after the period, coloured and counted down while the return is not filed. */
function ReturnDueDate({ dueDate, filed }: Readonly<{ dueDate: string; filed: boolean }>) {
  const { t, plural } = useI18n();
  const tc = t.weldbooksUs.salesTax.center;
  const { formatDate } = useWeldbooksFormat();
  const tone = filed ? 'later' : dueTone(daysUntil(dueDate));
  return (
    <>
      {' · '}
      <span
        className={cn(
          tone === 'overdue' && 'font-medium text-destructive',
          tone === 'soon' && 'text-amber-600 dark:text-amber-400',
        )}
      >
        {fill(tc.returnPage.due, { date: formatDate(dueDate) })}
        {filed ? '' : ` (${dueCountdown(tc.due, daysUntil(dueDate), plural)})`}
      </span>
    </>
  );
}

/** The return's title and badges, and its period, due date, basis and registration number. */
function ReturnHeading({ ret, status, filed }: Readonly<{ ret: TaxReturnDetail; status: string; filed: boolean }>) {
  const { t } = useI18n();
  const tc = t.weldbooksUs.salesTax.center;
  const tr = tc.returnPage;
  const { formatDate } = useWeldbooksFormat();
  const bases = tc.bases as Record<string, string>;

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">{fill(tr.title, { agency: ret.agency.name })}</h1>
        <ReturnStatusBadge status={status} />
        {ret.amendsReturnId ? (
          <Link to="/weldbooks/sales-tax/returns/$id" params={{ id: ret.amendsReturnId }}>
            <Badge variant="outline" className="hover:bg-accent">
              {tr.amendedReturn}
            </Badge>
          </Link>
        ) : null}
        {ret.overdue ? <Badge variant="destructive">{tr.overdue}</Badge> : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {fill(tr.periodRange, { start: formatDate(ret.periodStart), end: formatDate(ret.periodEnd) })}
        {ret.dueDate ? <ReturnDueDate dueDate={ret.dueDate} filed={filed} /> : null}
        {' · '}
        {fill(tc.basisLabel, { basis: bases[ret.reportingBasis] ?? ret.reportingBasis })}
        {ret.agency.registrationNumber ? ` · ${fill(tr.registration, { number: ret.agency.registrationNumber })}` : ''}
      </p>
    </div>
  );
}

interface PrimaryActionButtonProps {
  action: PrimaryAction | null;
  busy: boolean;
  calculating: boolean;
  reviewing: boolean;
  onCalculate: () => void;
  onReview: () => void;
  onFile: () => void;
  onPay: () => void;
}

/** The button for the return's next step. */
function PrimaryActionButton({
  action,
  busy,
  calculating,
  reviewing,
  onCalculate,
  onReview,
  onFile,
  onPay,
}: Readonly<PrimaryActionButtonProps>) {
  const { t } = useI18n();
  const ta = t.weldbooksUs.salesTax.center.returnPage.actions;
  const spinner = <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />;

  switch (action) {
    case 'calculate':
      return (
        <Button size="sm" onClick={onCalculate} disabled={busy}>
          {calculating ? spinner : null}
          {ta.calculate}
        </Button>
      );
    case 'review':
      return (
        <Button size="sm" onClick={onReview} disabled={busy}>
          {reviewing ? spinner : null}
          {ta.markReviewed}
        </Button>
      );
    case 'file':
      return (
        <Button size="sm" onClick={onFile}>
          {ta.fileReturn}
        </Button>
      );
    case 'pay':
      return (
        <Button size="sm" onClick={onPay}>
          {ta.recordPayment}
        </Button>
      );
    default:
      return null;
  }
}

interface ReturnToolbarProps extends Omit<PrimaryActionButtonProps, 'action' | 'busy'> {
  ret: TaxReturnDetail;
  status: string;
  editable: boolean;
  canUpdate: boolean;
  canFile: boolean;
  canDelete: boolean;
  exporting: boolean;
  onExport: () => void;
  onDelete: () => void;
}

/** The agency's portal, the CSV export, delete, recalculate and the button for the next step. */
function ReturnToolbar({
  ret,
  status,
  editable,
  canUpdate,
  canFile,
  canDelete,
  exporting,
  onExport,
  onDelete,
  ...actionProps
}: Readonly<ReturnToolbarProps>) {
  const { t } = useI18n();
  const ta = t.weldbooksUs.salesTax.center.returnPage.actions;
  const busy = actionProps.calculating || actionProps.reviewing;
  const canRecalculate = (status === 'calculated' || status === 'reviewed') && canUpdate;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {ret.agency.portalUrl ? (
        <Button asChild variant="ghost" size="sm">
          <a href={ret.agency.portalUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="mr-1 h-4 w-4" aria-hidden="true" />
            {ta.openPortal}
          </a>
        </Button>
      ) : null}
      <Button variant="outline" size="sm" onClick={onExport} disabled={exporting}>
        {exporting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="mr-1 h-4 w-4" aria-hidden="true" />}
        {exporting ? ta.exporting : ta.exportCsv}
      </Button>
      {editable && canDelete ? (
        <Button variant="outline" size="sm" onClick={onDelete}>
          <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />
          {ta.deleteReturn}
        </Button>
      ) : null}
      {canRecalculate ? (
        <Button variant="outline" size="sm" onClick={actionProps.onCalculate} disabled={busy}>
          {actionProps.calculating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {ta.recalculate}
        </Button>
      ) : null}
      <PrimaryActionButton action={primaryAction(status, canUpdate, canFile)} busy={busy} {...actionProps} />
    </div>
  );
}

/** Warns about documents that changed after filing, with a way to the exceptions. */
function ExceptionsBanner({ count, onReview }: Readonly<{ count: number; onReview: () => void }>) {
  const { t, plural } = useI18n();
  const tr = t.weldbooksUs.salesTax.center.returnPage;
  if (count <= 0) return null;
  return (
    <InfoBanner variant="warning"
      data-testid="exceptions-banner"
      action={
        <Button variant="outline" size="sm" onClick={onReview}>
          {tr.exceptions.review}
        </Button>
      }
    >
      <p>{plural(count, tr.exceptions.banner)}</p>
    </InfoBanner>
  );
}

interface ReturnWorksheetProps {
  ret: TaxReturnDetail;
  /** May change the adjustments. */
  canEdit: boolean;
  /** May calculate a return that was not calculated yet. */
  canCalculate: boolean;
  busy: boolean;
  calculating: boolean;
  onCalculate: () => void;
}

/** The worksheet and adjustments once the return is calculated; until then, a way to calculate it. */
function ReturnWorksheet({ ret, canEdit, canCalculate, busy, calculating, onCalculate }: Readonly<ReturnWorksheetProps>) {
  const { t } = useI18n();
  const tr = t.weldbooksUs.salesTax.center.returnPage;

  if (ret.summary !== null) {
    return (
      <>
        <WorksheetCard ret={ret} />
        <AdjustmentsCard ret={ret} canEdit={canEdit} />
      </>
    );
  }
  return (
    <EmptyState
      title={tr.notCalculated.title}
      description={tr.notCalculated.description}
      action={
        canCalculate ? (
          <Button onClick={onCalculate} disabled={busy}>
            {calculating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {tr.actions.calculate}
          </Button>
        ) : undefined
      }
    />
  );
}

function ReturnContent({ id }: Readonly<{ id: string }>) {
  const { t } = useI18n();
  const tc = t.weldbooksUs.salesTax.center;
  const tr = tc.returnPage;
  const { can } = usePermissions();
  const navigate = useNavigate();

  const returnQuery = useTaxReturn(id);
  const ret = returnQuery.data;
  const status = ret?.status ?? 'open';
  const filed = FILED_RETURN_STATUSES.includes(status);
  const editable = EDITABLE_RETURN_STATUSES.includes(status);

  const [tab, setTab] = useState<ReturnTab>('worksheet');
  const [fileOpen, setFileOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const calculate = useCalculateTaxReturn(id);
  const review = useReviewTaxReturn(id);
  const remove = useDeleteTaxReturn();
  // The stepper needs to know whether the check was clean once the return is reviewed.
  const preFile = usePreFileCheck(id, { enabled: status === 'reviewed' });
  const exceptions = useReturnExceptions(id, { enabled: filed });

  const canUpdate = can('taxes:update');
  const canFile = can('taxes:file');
  const canDelete = can('taxes:delete');
  const canCreate = can('taxes:create');

  /** Calculates the return; false when it did not work (the user was told). */
  const calculateReturn = async (): Promise<boolean> => {
    try {
      await calculate.mutateAsync();
      toast.success(tr.toasts.calculated);
      return true;
    } catch (err) {
      toast.error(tr.toasts.calculateFailed, { description: err instanceof Error ? err.message : undefined });
      return false;
    }
  };

  const reviewReturn = async () => {
    try {
      await review.mutateAsync();
      toast.success(tr.toasts.reviewed);
    } catch (err) {
      toast.error(tr.toasts.reviewFailed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  const deleteReturn = async () => {
    try {
      await remove.mutateAsync(id);
      toast.success(tr.toasts.deleted);
      setDeleteOpen(false);
      await navigate({ to: '/weldbooks/sales-tax/returns' });
    } catch (err) {
      toast.error(tr.toasts.deleteFailed, { description: err instanceof Error ? err.message : undefined });
      setDeleteOpen(false);
    }
  };

  const exportCsv = async () => {
    if (!ret) return;
    setExporting(true);
    try {
      const { blob, filename } = await salesTaxCenterApi.exportReturn(id);
      downloadBlob(blob, filename ?? `sales-tax-${ret.agency.stateCode.toLowerCase()}-${ret.periodStart}-${ret.periodEnd}.csv`);
    } catch (err) {
      toast.error(tr.toasts.exportFailed, { description: err instanceof Error ? err.message : undefined });
    } finally {
      setExporting(false);
    }
  };

  if (returnQuery.isLoading) return <ReturnSkeleton />;
  if (returnQuery.isError || !ret) {
    return <ReturnLoadFailed error={returnQuery.error} onRetry={() => void returnQuery.refetch()} />;
  }

  const busy = calculate.isPending || review.isPending;
  const onCalculate = () => void calculateReturn();

  return (
    <div className="space-y-4">
      <div>
        <Link
          to="/weldbooks/sales-tax/returns"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {tr.back}
        </Link>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <ReturnHeading ret={ret} status={status} filed={filed} />
        <ReturnToolbar
          ret={ret}
          status={status}
          editable={editable}
          canUpdate={canUpdate}
          canFile={canFile}
          canDelete={canDelete}
          exporting={exporting}
          calculating={calculate.isPending}
          reviewing={review.isPending}
          onExport={() => void exportCsv()}
          onDelete={() => setDeleteOpen(true)}
          onCalculate={onCalculate}
          onReview={() => void reviewReturn()}
          onFile={() => setFileOpen(true)}
          onPay={() => setPayOpen(true)}
        />
      </div>

      <Card>
        <CardContent className="p-4">
          <ReturnStepper status={status} preFileOk={preFile.data?.ok === true} />
        </CardContent>
      </Card>

      <ExceptionsBanner count={exceptions.data?.totals.open.documents ?? 0} onReview={() => setTab('exceptions')} />

      <Tabs value={tab} onValueChange={(value) => setTab(value as ReturnTab)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="worksheet">{tr.tabs.worksheet}</TabsTrigger>
          <TabsTrigger value="documents">{tr.tabs.documents}</TabsTrigger>
          <TabsTrigger value="checks">{tr.tabs.checks}</TabsTrigger>
          {filed ? <TabsTrigger value="exceptions">{tr.tabs.exceptions}</TabsTrigger> : null}
        </TabsList>

        <TabsContent value="worksheet" className="space-y-4">
          {filed ? <FilingCard ret={ret} /> : null}
          <ReturnWorksheet
            ret={ret}
            canEdit={editable && canUpdate}
            canCalculate={canUpdate}
            busy={busy}
            calculating={calculate.isPending}
            onCalculate={onCalculate}
          />
          <AmendmentsCard ret={ret} />
          <NotesCard ret={ret} canEdit={canUpdate} />
        </TabsContent>

        <TabsContent value="documents" className="space-y-4">
          <DocumentsCard returnId={id} enabled={tab === 'documents'} />
        </TabsContent>

        <TabsContent value="checks" className="space-y-4">
          <PreFileCheckCard ret={ret} enabled={tab === 'checks'} />
          <LiabilityCheckCard ret={ret} enabled={tab === 'checks'} />
        </TabsContent>

        {filed ? (
          <TabsContent value="exceptions" className="space-y-4">
            <ExceptionsCard ret={ret} canCarryForward={canUpdate} canAmend={canCreate} />
          </TabsContent>
        ) : null}
      </Tabs>

      <FileReturnDialog
        ret={ret}
        open={fileOpen}
        onOpenChange={setFileOpen}
        findingsCount={preFile.data?.findings.length ?? 0}
        onRecalculate={calculateReturn}
        onRecordPayment={() => setPayOpen(true)}
      />
      <PaymentDialog ret={ret} open={payOpen} onOpenChange={setPayOpen} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={tr.deleteConfirm.title}
        description={tr.deleteConfirm.description}
        confirmLabel={tr.deleteConfirm.confirm}
        cancelLabel={tc.common.cancel}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={deleteReturn}
      />
    </div>
  );
}

/** One return of the Sales Tax Center: the worksheet and the flow from calculation to payment. */
export default function SalesTaxReturnPage() {
  // Documents stack as panels, synced to `?stack=`.
  useObjectPanelUrlSyncHere();
  const { id } = useParams({ strict: false }) as { id: string };
  return (
    <SalesTaxGate>
      <div className="p-4 sm:p-6">
        <ReturnContent id={id} />
      </div>
    </SalesTaxGate>
  );
}
