/**
 * VAT return object panel (WeldBooks).
 *
 * Built on the same shell as the company / person / bank account panels:
 * `useObjectPanelShell` + `EntityDetailView` + `ObjectPanelTabs`, so it
 * inherits the shared header chrome, the panel↔fullscreen toggle and the
 * stacking/back behaviour. It replaces the standalone `/weldbooks/vat/:id`
 * page, which now redirects to the list with this panel open in fullscreen.
 *
 * Tabs: Details · Return boxes · History.
 */

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  CircleDot,
  Download,
  EllipsisVertical,
  Hash,
  Link as LinkIcon,
  RefreshCw,
  Repeat,
  Scale,
  Send,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { EntityDetailView } from '@weldsuite/ui/components/entity-detail-view';
import {
  useObjectPanel,
  useObjectPanelShell,
  type ObjectPanelComponentProps,
} from '@/components/object-panel';
import { EntityAuditPanel } from '@/components/entity-audit-panel';
import { StatusChip } from '@/components/accounting/weldbooks-row-cells';
import { FilingStatusSummary, PreprodBadge, RejectionNotice } from '@/components/accounting/digipoort-filing';
import { ConfigurablePanelTabs } from '@/components/objects/_shared/configurable-panel-tabs';
import {
  PanelRow,
  PanelSection,
  useCopyPanelLink,
} from '@/components/objects/_shared/record-panel-parts';
import { tabBodyClassName } from '@/components/objects/_shared/tab-empty-state';
import { TabListRow, TabListScope } from '@/components/objects/_shared/tab-list-row';
import { RecordQuestionChat } from '@/components/accounting/questions/record-question-chat';
import { isQuestionsAvailable } from '@/hooks/queries/use-weldbooks-questions-queries';
import { VatNotAvailable } from '@/app/weldbooks/vat/components/vat-not-available';
import { accountingApi, type VatReturn } from '@/lib/api/domains/weldbooks';
import { isFeatureAvailable } from '@/lib/edition';
import type { FilingStatus } from '@/lib/weldbooks/annual-report-model';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useCurrentJurisdiction } from '@/lib/weldbooks/use-jurisdiction';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { copiedReportCountry, vatTotalLabels, type VatReportCountry } from '@/lib/weldbooks/vat-report';
import {
  canCheckFilingStatus,
  canDeleteVatReturn,
  canFileVatReturn,
  canRecalculateVatReturn,
  isFiledVatReturn,
  isSubmittedVatReturn,
  vatStatusTone,
  vatTotalToneClass,
  VAT_BOXES,
  VAT_TOTAL_KEYS,
} from './vat-return-model';
import { CopyByHandNotice, CountryBoxesTab } from './country-boxes';
import { MarkVatFiledDialog } from './mark-vat-filed-dialog';
import { VatCheckSection } from './vat-check-section';
import { getVatReturnTabs, type VatReturnTab } from './vat-return-tabs';
import {
  useDeleteVatReturn,
  useFileVatReturn,
  useMarkVatReturnFiled,
  useRecalculateVatReturn,
  useVatFilingStatus,
  useVatReturn,
  useVatSuppletie,
} from './use-vat-return-data';

const VAT_RETURN_PANEL_WIDTH = 480;
const VAT_RETURN_TYPE = 'vat_return';
const AMOUNT_CELL = 'w-[88px] flex-shrink-0 text-right text-sm tabular-nums';

type Translations = ReturnType<typeof useI18n>['t'];

/** The labels of a return's statuses: the VAT page's own, over the shared ones. */
function useVatStatusLabels(t: Translations): Record<string, string> {
  return useMemo(
    () => ({ ...t.accounting.vat.statuses, ...t.accounting.statusLabels.vatReturn }),
    [t],
  );
}

function periodTypeName(type: string, t: Translations): string {
  const types = t.accounting.vat.periodTypes as Record<string, string>;
  return type === 'yearly' || type === 'annual' ? types.annual : (types[type] ?? type);
}

function VatReturnTitle({ vr, t }: Readonly<{ vr?: VatReturn; t: Translations }>) {
  const { formatDate } = useWeldbooksFormat();
  const statusLabels = useVatStatusLabels(t);
  if (!vr) return <div className="h-4 w-32 rounded bg-muted animate-pulse" />;
  const tv = t.accounting.vat;
  const period = vr.periodLabel ?? `${formatDate(vr.periodStart)} — ${formatDate(vr.periodEnd)}`;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="relative top-px truncate text-[15px] font-medium text-foreground">
        {tv.vatReturnTitle.replace('{period}', period)}
      </span>
      <span className="flex-shrink-0">
        <StatusChip tone={vatStatusTone(vr.status)}>{statusLabels[vr.status] ?? vr.status}</StatusChip>
      </span>
      <span className="flex-shrink-0">
        <PreprodBadge row={vr} />
      </span>
    </div>
  );
}

// ─── Actions ───────────────────────────────────────────────────────────────

/** A date-only value renders as a date, a full timestamp as date and time. */
function formatFiledAt(
  filedAt: string | null | undefined,
  formatDate: (value: string) => string,
  formatDateTime: (value: string) => string,
): string | null {
  if (!filedAt) return null;
  return filedAt.length <= 10 ? formatDate(filedAt) : formatDateTime(filedAt);
}

async function downloadVatReturnXml(id: string) {
  const xml = await accountingApi.getVatReturnXml(id);
  const blob = new Blob([xml], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `btw-aangifte-${id}.xml`;
  a.click();
  URL.revokeObjectURL(url);
}

/** The primary action of a return that can be filed: file it to the tax office, or mark it as filed. */
function VatFileButton({
  digipoort,
  filing,
  onFile,
  onMarkFiled,
  t,
}: Readonly<{ digipoort: boolean; filing: boolean; onFile: () => void; onMarkFiled: () => void; t: Translations }>) {
  const st = useTranslations();
  const tv = t.accounting.vat;
  if (!digipoort) {
    return (
      <Button size="sm" className="mr-1 h-7" onClick={onMarkFiled}>
        <CheckCircle2 className="h-3.5 w-3.5" />
        {st('sweep.weldbooks.records.markFiled')}
      </Button>
    );
  }
  return (
    <Button
      size="sm"
      className="mr-1 h-7"
      title={tv.fileToTax}
      aria-label={tv.fileToTax}
      onClick={onFile}
      disabled={filing}
    >
      <Send className="h-3.5 w-3.5" />
      {filing ? tv.filing : tv.file}
    </Button>
  );
}

/** The menu item that recalculates an open return's boxes from the ledger. */
function VatRecalculateItem({
  recalculating,
  onRecalculate,
  t,
}: Readonly<{ recalculating: boolean; onRecalculate: () => void; t: Translations }>) {
  const tv = t.accounting.vat;
  return (
    <DropdownMenuItem onClick={onRecalculate} disabled={recalculating}>
      <RefreshCw />
      {recalculating ? tv.recalculating : tv.recalculate}
    </DropdownMenuItem>
  );
}

/** The menu items beside filing through Digipoort: mark a return filed elsewhere, or read what became of a sent one. */
function VatDigipoortItems({
  canMarkFiled,
  canCheckStatus,
  checkingStatus,
  onMarkFiled,
  onCheckStatus,
  t,
}: Readonly<{
  canMarkFiled: boolean;
  canCheckStatus: boolean;
  checkingStatus: boolean;
  onMarkFiled: () => void;
  onCheckStatus: () => void;
  t: Translations;
}>) {
  const st = useTranslations();
  const tv = t.accounting.vat;
  return (
    <>
      {canMarkFiled ? (
        <DropdownMenuItem onClick={onMarkFiled}>
          <CheckCircle2 />
          {st('sweep.weldbooks.records.markFiled')}
        </DropdownMenuItem>
      ) : null}
      {canCheckStatus ? (
        <DropdownMenuItem onClick={onCheckStatus} disabled={checkingStatus}>
          <ShieldCheck />
          {checkingStatus ? tv.checkingStatus : tv.checkStatus}
        </DropdownMenuItem>
      ) : null}
    </>
  );
}

function VatReturnActions({
  vr,
  country,
  filing,
  checkingStatus,
  checkingCorrections,
  recalculating,
  onFile,
  onMarkFiled,
  onCheckStatus,
  onCheckCorrections,
  onRecalculate,
  onDelete,
  t,
}: Readonly<{
  vr?: VatReturn;
  /** Set for a return that is copied by hand: nothing to send, and no file. */
  country: VatReportCountry | null;
  filing: boolean;
  checkingStatus: boolean;
  checkingCorrections: boolean;
  recalculating: boolean;
  onFile: () => void;
  onMarkFiled: () => void;
  onCheckStatus: () => void;
  onCheckCorrections: () => void;
  onRecalculate: () => void;
  onDelete: () => void;
  t: Translations;
}>) {
  const st = useTranslations();
  const { can } = usePermissions();
  const copyLink = useCopyPanelLink('/weldbooks/vat', VAT_RETURN_TYPE, vr?.id ?? '');
  if (!vr) return null;
  const tv = t.accounting.vat;

  const handleXmlDownload = async () => {
    try {
      await downloadVatReturnXml(vr.id);
    } catch (err) {
      toast.error((err instanceof Error ? err.message : '') || st('sweep.weldbooks.common.unknownError'));
    }
  };

  const filed = isFiledVatReturn(vr.status);
  const digipoort = !country && isFeatureAvailable('vat-digipoort');
  const canFile = canFileVatReturn(vr.status) && can('reports:update');
  const correctionsLabel = country ? t.weldbooksVatReport.checkCorrections : tv.suppletieButton;

  return (
    <div className="flex items-center gap-0.5">
      {canFile ? (
        <VatFileButton digipoort={digipoort} filing={filing} onFile={onFile} onMarkFiled={onMarkFiled} t={t} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 data-[state=open]:bg-accent dark:data-[state=open]:bg-accent/50"
            aria-label={st('sweep.entities.moreActions')}
          >
            <EllipsisVertical className="h-4 w-4 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {digipoort ? (
            <VatDigipoortItems
              canMarkFiled={canFile}
              canCheckStatus={canCheckFilingStatus(vr.status)}
              checkingStatus={checkingStatus}
              onMarkFiled={onMarkFiled}
              onCheckStatus={onCheckStatus}
              t={t}
            />
          ) : null}
          {filed && can('reports:create') ? (
            <DropdownMenuItem onClick={onCheckCorrections} disabled={checkingCorrections}>
              <Repeat />
              {checkingCorrections ? tv.suppletieChecking : correctionsLabel}
            </DropdownMenuItem>
          ) : null}
          {canRecalculateVatReturn(vr) && can('reports:create') ? (
            <VatRecalculateItem recalculating={recalculating} onRecalculate={onRecalculate} t={t} />
          ) : null}
          {country ? null : (
            <DropdownMenuItem onClick={() => void handleXmlDownload()}>
              <Download />
              {tv.downloadXml}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => void copyLink()}>
            <LinkIcon />
            {st('sweep.entities.copyLink')}
          </DropdownMenuItem>
          {canDeleteVatReturn(vr.status) && can('reports:delete') ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <Trash2 />
                {tv.deleteReturn}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// ─── Details tab ───────────────────────────────────────────────────────────

/** The return was filed from this panel a moment ago: `sent` when it went through Digipoort and waits for an answer. */
type FiledNotice = 'filed' | 'sent' | null;

/** What happened to the filing: just filed or sent, rejected, waiting for the Belastingdienst, or failed. */
function VatFilingNotices({
  vr,
  filedNotice,
  filingError,
  t,
}: Readonly<{ vr: VatReturn; filedNotice: FiledNotice; filingError: string | null; t: Translations }>) {
  const tv = t.accounting.vat;
  const td = t.weldbooksNl.digipoort;
  return (
    <>
      {filedNotice ? (
        <p className="flex items-center gap-1 text-sm text-green-600 dark:text-green-400" role="status">
          <CheckCircle2 className="h-4 w-4" />
          {filedNotice === 'sent' ? td.vatSubmitted : tv.filedSuccess}
        </p>
      ) : null}
      {vr.status === 'rejected' ? (
        <RejectionNotice
          title={td.rejectedTitle}
          reason={vr.rejectionReason}
          noReason={td.rejectedNoReason}
          fileAgain={td.rejectedFileAgain}
        />
      ) : null}
      {isSubmittedVatReturn(vr.status) ? (
        <InfoBanner variant="info" title={td.submittedTitle}>
          {td.submittedBody}
        </InfoBanner>
      ) : null}
      {filingError ? (
        <p className="flex items-center gap-1 text-sm text-red-600 dark:text-red-400" role="alert">
          <AlertCircle className="h-4 w-4" />
          {filingError}
        </p>
      ) : null}
    </>
  );
}

/** When, by whom and under which reference the return was filed. */
function FiledRows({ vr, country, t }: Readonly<{ vr: VatReturn; country: VatReportCountry | null; t: Translations }>) {
  const { formatDate, formatDateTime } = useWeldbooksFormat();
  const st = useTranslations();
  const tv = t.accounting.vat;
  if (!vr.filingReference && !vr.filedAt) return null;
  const digipoort = !country && isFeatureAvailable('vat-digipoort');
  return (
    <>
      {vr.filingReference ? (
        <PanelRow
          icon={Hash}
          label={digipoort ? tv.digipoortKenmerk : st('sweep.weldbooks.records.filingReference')}
          value={vr.filingReference}
        />
      ) : null}
      <PanelRow
        icon={CalendarDays}
        label={tv.filedAt}
        value={formatFiledAt(vr.filedAt, formatDate, formatDateTime)}
        tabular
      />
      <PanelRow icon={User} label={tv.filedBy} value={vr.filedBy} />
    </>
  );
}

function VatReturnDetailsTab({
  vr,
  country,
  filedNotice,
  filingError,
  statusResult,
  t,
}: Readonly<{
  vr: VatReturn;
  country: VatReportCountry | null;
  filedNotice: FiledNotice;
  filingError: string | null;
  /** The answer of the last status check made from this panel. */
  statusResult: FilingStatus | null;
  t: Translations;
}>) {
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const statusLabels = useVatStatusLabels(t);
  const tv = t.accounting.vat;
  const rubrieken = vr.rubrieken ?? {};
  const total = rubrieken.r5g ?? 0;
  const totals = vatTotalLabels(country, t);

  return (
    <div className="@container p-4 space-y-4">
      {/* The Check step comes first: what is still open in the period, before the return is filed. */}
      <VatCheckSection vatReturnId={vr.id} filed={isFiledVatReturn(vr.status)} />

      <VatFilingNotices vr={vr} filedNotice={filedNotice} filingError={filingError} t={t} />

      {country && canFileVatReturn(vr.status) ? <CopyByHandNotice country={country} /> : null}

      <div className="space-y-1">
        <PanelRow icon={ArrowUpRight} label={totals.due} value={formatMoney(rubrieken.r5a)} />
        <PanelRow icon={ArrowDownLeft} label={totals.deductible} value={formatMoney(rubrieken.r5b)} />
        <PanelRow
          icon={Scale}
          label={totals.balance}
          value={formatMoney(total)}
          renderValue={(value) => <span className={vatTotalToneClass(total)}>{value}</span>}
        />
        <PanelRow
          icon={CircleDot}
          label={tv.status}
          value={statusLabels[vr.status] ?? vr.status}
          renderValue={(value) => <StatusChip tone={vatStatusTone(vr.status)}>{value}</StatusChip>}
        />
        <PanelRow
          icon={CalendarDays}
          label={tv.period}
          value={`${formatDate(vr.periodStart)} — ${formatDate(vr.periodEnd)}`}
          tabular
        />
        <PanelRow icon={Repeat} label={tv.type} value={periodTypeName(vr.periodType, t)} />
        {vr.suppletieDeadline ? (
          <PanelRow
            icon={CalendarClock}
            label={tv.suppletieDeadlineLabel}
            value={formatDate(vr.suppletieDeadline)}
            renderValue={(value) => <span className="text-amber-700 dark:text-amber-400">{value}</span>}
            tabular
          />
        ) : null}
        {vr.status === 'rejected' && vr.rejectedAt ? (
          <PanelRow icon={CalendarDays} label={t.weldbooksNl.digipoort.rejectedAt} value={formatDate(vr.rejectedAt)} tabular />
        ) : null}
        <FiledRows vr={vr} country={country} t={t} />
      </div>

      {canRecalculateVatReturn(vr) ? <p className="text-xs text-muted-foreground">{tv.recalculateHint}</p> : null}

      {statusResult ? <FilingStatusSummary status={statusResult} /> : null}

      {vr.notes ? (
        <PanelSection title={tv.notesSection}>
          <p className="whitespace-pre-wrap text-sm">{vr.notes}</p>
        </PanelSection>
      ) : null}
    </div>
  );
}

// ─── Return boxes tab ──────────────────────────────────────────────────────

function VatReturnBoxesTab({ vr, t }: Readonly<{ vr: VatReturn; t: Translations }>) {
  const { formatMoney } = useWeldbooksFormat();
  const tv = t.accounting.vat;
  const rubrieken = vr.rubrieken ?? {};
  const labels = tv.rubriekLabels;

  return (
    <TabListScope>
      <div className="flex items-center gap-4 border-b border-gray-200/70 px-4 py-2 text-xs text-muted-foreground dark:border-border">
        <span className="min-w-0 flex-1" />
        <span className={AMOUNT_CELL}>{tv.colTurnover}</span>
        <span className={AMOUNT_CELL}>{tv.colVat}</span>
        <span className="w-[40px] flex-shrink-0" />
      </div>
      {VAT_BOXES.map(({ key, turnover, vat }) => {
        const label = labels[key as keyof typeof labels];
        return (
          <TabListRow key={key} label={label}>
            <span className="min-w-0 flex-1 text-sm">{label}</span>
            <span className={AMOUNT_CELL}>{formatMoney(rubrieken[turnover])}</span>
            <span className={AMOUNT_CELL}>{vat ? formatMoney(rubrieken[vat]) : ''}</span>
          </TabListRow>
        );
      })}
      {VAT_TOTAL_KEYS.map((key) => (
        <TabListRow key={key} label={labels[key]}>
          <span className={cn('min-w-0 flex-1 text-sm font-medium', key === 'r5g' && 'font-semibold')}>
            {labels[key]}
          </span>
          <span className={AMOUNT_CELL} />
          <span className={cn(AMOUNT_CELL, 'font-medium', key === 'r5g' && 'font-semibold')}>
            {formatMoney(rubrieken[key])}
          </span>
        </TabListRow>
      ))}
    </TabListScope>
  );
}

function VatReturnTabBody({
  vr,
  country,
  activeTab,
  filedNotice,
  filingError,
  statusResult,
  t,
}: Readonly<{
  vr: Parameters<typeof VatReturnBoxesTab>[0]['vr'];
  country: VatReportCountry | null;
  activeTab: VatReturnTab['id'];
  filedNotice: FiledNotice;
  filingError: string | null;
  statusResult: FilingStatus | null;
  t: Translations;
}>) {
  if (activeTab === 'boxes' && country) return <CountryBoxesTab vr={vr} country={country} />;
  if (activeTab === 'boxes') return <VatReturnBoxesTab vr={vr} t={t} />;
  if (activeTab === 'chat') {
    return <RecordQuestionChat recordType="vat_return" recordId={vr.id} name={vr.periodLabel ?? undefined} />;
  }
  if (activeTab === 'history') return <EntityAuditPanel entityType={VAT_RETURN_TYPE} entityId={vr.id} />;
  return (
    <VatReturnDetailsTab
      vr={vr}
      country={country}
      filedNotice={filedNotice}
      filingError={filingError}
      statusResult={statusResult}
      t={t}
    />
  );
}

// ─── Panel ─────────────────────────────────────────────────────────────────

export function VatReturnPanel(props: Readonly<ObjectPanelComponentProps>) {
  const { id, onClose, initialTab } = props;
  const { t } = useI18n();
  const st = useTranslations();
  const tv = t.accounting.vat;
  const { open: openPanel } = useObjectPanel();
  const { code, features, isResolved, isError: jurisdictionError } = useCurrentJurisdiction();
  const country = copiedReportCountry(features, code);
  const available = features.vatReturn || country !== null;

  const vatQuery = useVatReturn(id);
  const vr = vatQuery.data?.data;

  const fileMutation = useFileVatReturn(id);
  const markFiledMutation = useMarkVatReturnFiled(id);
  const [markFiledOpen, setMarkFiledOpen] = useState(false);
  const deleteMutation = useDeleteVatReturn(id);
  const suppletieMutation = useVatSuppletie(id);
  const recalculateMutation = useRecalculateVatReturn();
  const statusMutation = useVatFilingStatus(id);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const jurisdictionPending = !isResolved && !jurisdictionError;
  const shell = useObjectPanelShell({
    ...props,
    width: VAT_RETURN_PANEL_WIDTH,
    loading: (vatQuery.isLoading && !vr) || jurisdictionPending,
  });
  const mode = shell.mode;

  const tabs = useMemo(
    () =>
      getVatReturnTabs({
        details: st('sweep.entities.detailsTab'),
        boxes: tv.rubrieken,
        history: st('sweep.entities.auditLogTab'),
        chat: t.weldbooksQuestions.chat.tab,
        showChat: isQuestionsAvailable(),
      }),
    [st, t.weldbooksQuestions.chat.tab, tv.rubrieken],
  );

  const initial = useMemo<VatReturnTab['id']>(() => {
    const match = tabs.find((tab) => tab.id === initialTab);
    return match?.id ?? 'overview';
  }, [initialTab, tabs]);
  const [activeTab, setActiveTab] = useState<VatReturnTab['id']>(initial);

  const handleDelete = () => {
    deleteMutation.mutate(undefined, {
      onSuccess: () => {
        toast.success(tv.returnDeleted);
        setConfirmDelete(false);
        onClose();
      },
      onError: (err) => {
        toast.error(tv.returnDeleteFailed, { description: err instanceof Error ? err.message : undefined });
        setConfirmDelete(false);
      },
    });
  };

  const handleCheckCorrections = () => {
    suppletieMutation.mutate(undefined, {
      onSuccess: (res) => {
        const result = res.data;
        toast.info(result.message);
        // A correction is a return of its own: open it on top, so back returns to this one.
        if (result.correctionRequired && result.id) {
          openPanel({ type: VAT_RETURN_TYPE, id: result.id, mode, stack: true });
        }
      },
      onError: (err) => toast.error(err?.message ?? st('sweep.weldbooks.vat.suppletieCheckFailed')),
    });
  };

  const handleRecalculate = () => {
    if (!vr) return;
    recalculateMutation.mutate(vr, {
      onSuccess: () => toast.success(tv.recalculatedFromLedger),
      onError: (err) =>
        toast.error(tv.recalculateFailed, { description: err instanceof Error ? err.message : undefined }),
    });
  };

  const handleCheckStatus = () => {
    statusMutation.mutate(undefined, {
      onSuccess: (res) => {
        // A failed lookup answers `{ success: false, error }`: say why instead of reporting "unknown".
        if (res.data.success === false) {
          toast.error(res.data.error ?? st('sweep.weldbooks.vat.statusCheckFailed'));
          return;
        }
        toast.info(tv.statusResult.replace('{status}', String(res.data.status)));
      },
      onError: (err) => toast.error(err?.message ?? st('sweep.weldbooks.vat.statusCheckFailed')),
    });
  };

  const filingError = fileMutation.isError
    ? tv.filingFailed.replace(
        '{error}',
        fileMutation.error?.message || st('sweep.weldbooks.common.unknownError'),
      )
    : null;

  let filedNotice: FiledNotice = null;
  if (fileMutation.isSuccess) filedNotice = fileMutation.data?.data?.status === 'submitted' ? 'sent' : 'filed';
  else if (markFiledMutation.isSuccess) filedNotice = 'filed';

  let body = null;
  if (!jurisdictionPending && !available) {
    body = <VatNotAvailable title={tv.notAvailableTitle} description={tv.notAvailableDescription} />;
  } else if (!vatQuery.isLoading && vatQuery.isError) {
    body = <div className="p-4 text-sm text-destructive">{st('sweep.entities.failedToLoad')}</div>;
  } else if (!vatQuery.isLoading && !vr) {
    body = <div className="p-6 text-center text-sm text-muted-foreground">{tv.vatNotFound}</div>;
  } else if (vr) {
    body = (
      <VatReturnTabBody
        vr={vr}
        country={country}
        activeTab={activeTab}
        filedNotice={filedNotice}
        statusResult={statusMutation.data?.data ?? null}
        filingError={filingError}
        t={t}
      />
    );
  }

  return (
    <>
      <EntityDetailView
        {...shell.entityDetailViewProps}
        contentClassName={tabBodyClassName(mode)}
        title={<VatReturnTitle vr={vr} t={t} />}
        actions={
          <VatReturnActions
            vr={available ? vr : undefined}
            country={country}
            filing={fileMutation.isPending}
            checkingStatus={statusMutation.isPending}
            checkingCorrections={suppletieMutation.isPending}
            recalculating={recalculateMutation.isPending}
            onFile={() => fileMutation.mutate()}
            onMarkFiled={() => setMarkFiledOpen(true)}
            onCheckStatus={handleCheckStatus}
            onCheckCorrections={handleCheckCorrections}
            onRecalculate={handleRecalculate}
            onDelete={() => setConfirmDelete(true)}
            t={t}
          />
        }
        tabs={
          <ConfigurablePanelTabs
            objectType={VAT_RETURN_TYPE}
            tabs={tabs}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            mode={mode}
          />
        }
      >
        {body}
      </EntityDetailView>

      <MarkVatFiledDialog
        open={markFiledOpen}
        onOpenChange={setMarkFiledOpen}
        pending={markFiledMutation.isPending}
        onSubmit={(values) =>
          markFiledMutation.mutate(values, {
            onSuccess: () => {
              setMarkFiledOpen(false);
              toast.success(st('sweep.weldbooks.records.markedFiled'));
            },
            onError: (err) =>
              toast.error(st('sweep.weldbooks.records.markFiledFailed'), {
                description: err instanceof Error ? err.message : undefined,
              }),
          })
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={tv.deleteReturnTitle}
        description={tv.deleteReturnDescription}
        confirmLabel={tv.deleteReturn}
        cancelLabel={tv.keepReturn}
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={handleDelete}
      />
    </>
  );
}
