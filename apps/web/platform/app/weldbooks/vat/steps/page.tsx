/**
 * The VAT return, step by step (edition feature `books-assistant`): the return
 * fills the screen and WeldAgent leads through it, from what is due, past what
 * is still open in the period, to filing it. Filing waits for the person's own
 * click; nothing here files by itself.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { useTranslations } from '@weldsuite/i18n/client';
import { AskQuestionDialog } from '@/components/accounting/questions/ask-question-dialog';
import { StatusChip } from '@/components/accounting/weldbooks-row-cells';
import { AppIcon } from '@/components/app-icon';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { MarkVatFiledDialog } from '@/components/objects/vat-return/mark-vat-filed-dialog';
import {
  useFileVatReturn,
  useMarkVatReturnFiled,
  useRecalculateVatReturn,
  useVatReturn,
} from '@/components/objects/vat-return/use-vat-return-data';
import { VAT_CHECK_TARGETS } from '@/components/objects/vat-return/vat-check-section';
import { canRecalculateVatReturn, isFiledVatReturn, vatStatusTone } from '@/components/objects/vat-return/vat-return-model';
import { LeadIsland, type LeadAction } from '@/components/weldagent/work/lead-island';
import { useAccountingVatReturns } from '@/hooks/queries/use-accounting-queries';
import { isBooksAssistantAvailable } from '@/hooks/queries/use-weldbooks-assistant-queries';
import { isQuestionsAvailable, useVatReturnChecks } from '@/hooks/queries/use-weldbooks-questions-queries';
import type { VatReturn } from '@/lib/api/domains/weldbooks';
import type { VatChecks } from '@/lib/api/domains/weldbooks-questions';
import { isFeatureAvailable } from '@/lib/edition';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { useCurrentJurisdiction } from '@/lib/weldbooks/use-jurisdiction';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { boxNumber, vatReportCountry, type VatReportCountry } from '@/lib/weldbooks/vat-report';
import { fill } from '../../today/question-model';
import { amountOf, countryVatRows, previousReturn, stepKey, vatRows, vatSteps, type VatStep } from './vat-steps';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

const CELLS = 'grid grid-cols-[minmax(0,1fr)_6.5rem] items-baseline gap-x-4 px-4 sm:grid-cols-[minmax(0,1fr)_8rem_8rem] md:px-6';

/** The names of the boxes: the Dutch ones, or those of a return copied by hand with their numbers in front. */
function useBoxLabels(country: VatReportCountry | null): Record<string, string> {
  const { t } = useI18n();
  if (!country) return t.accounting.vat.rubriekLabels;
  const { countries, due, deductible, balance } = t.weldbooksVatReport;
  const boxes = Object.entries(countries[country].boxes).map(([key, label]) => [key, `${boxNumber(key)}. ${label}`]);
  return { ...Object.fromEntries(boxes), r5a: due, r5b: deductible, r5g: balance };
}

/** The boxes of the return, the one the step is about in the agent's colour. */
function ReturnTable({ vr, box, country }: Readonly<{ vr: VatReturn; box: string; country: VatReportCountry | null }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.vat;
  const labels = useBoxLabels(country);
  const { formatMoney } = useWeldbooksFormat();
  return (
    <>
      <div aria-hidden="true" className={cn(CELLS, 'sticky top-0 z-20 border-b bg-muted py-2 text-xs font-medium text-muted-foreground')}>
        <span>{copy.columns.what}</span>
        <span className="hidden text-right sm:block">{t.accounting.vat.colTurnover}</span>
        <span className="text-right">{t.accounting.vat.colVat}</span>
      </div>
      <ul aria-label={copy.boxes}>
        {(country ? countryVatRows(vr, country) : vatRows(vr)).map((row) => {
          const current = row.key === box;
          return (
            <li
              key={row.key}
              aria-current={current || undefined}
              className={cn(
                CELLS,
                'relative border-b py-3 text-sm',
                (row.total || current) && 'font-medium',
                current && 'z-10 bg-agent-soft outline outline-2 -outline-offset-2 outline-agent-ink',
              )}
            >
              <span className="min-w-0">{labels[row.key]}</span>
              <span className="hidden text-right tabular-nums sm:block">{row.turnover === null ? '' : formatMoney(row.turnover)}</span>
              <span className="text-right tabular-nums">{row.vat === null ? '' : formatMoney(row.vat)}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** "You pay €6,214.00" or "You get €120.00 back", and how that differs from the return before it. */
function useTotalText() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.vat;
  const { formatMoney } = useWeldbooksFormat();
  const total = (amount: number) => fill(amount < 0 ? copy.back : copy.pay, { amount: formatMoney(Math.abs(amount)) });
  const compared = (vr: VatReturn, all: readonly VatReturn[]) => {
    const before = previousReturn(vr, all);
    if (!before) return null;
    const difference = amountOf(vr, 'r5g') - amountOf(before, 'r5g');
    if (difference === 0) return copy.same;
    return fill(difference > 0 ? copy.more : copy.less, { amount: formatMoney(Math.abs(difference)) });
  };
  return { total, compared };
}

/** Filing the return, or writing down that it was filed elsewhere. */
function useFiling(id: string) {
  const { t } = useI18n();
  const file = useFileVatReturn(id);
  const mark = useMarkVatReturnFiled(id);
  const st = useTranslations();
  const [marking, setMarking] = useState(false);
  const dialog = (
    <MarkVatFiledDialog
      open={marking}
      onOpenChange={setMarking}
      pending={mark.isPending}
      onSubmit={(values) =>
        mark.mutate(values, {
          onSuccess: () => setMarking(false),
          onError: (error) => toast.error(st('sweep.weldbooks.records.markFiledFailed'), { description: messageOf(error) }),
        })
      }
    />
  );
  return {
    dialog,
    pending: file.isPending,
    error: file.isError ? fill(t.accounting.vat.filingFailed, { error: messageOf(file.error) }) : null,
    send: () => file.mutate(),
    write: () => setMarking(true),
  };
}

function Lead({
  vr,
  country,
  all,
  checks,
  step,
  onStep,
}: Readonly<{
  vr: VatReturn;
  country: VatReportCountry | null;
  all: readonly VatReturn[];
  checks: Partial<VatChecks> | undefined;
  step: string | null;
  onStep: (key: string) => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.vat;
  const { formatMoney } = useWeldbooksFormat();
  const router = useRouter();
  const canFile = useCan('reports:update');
  const canCount = useCan('reports:create') && canRecalculateVatReturn(vr);
  const { total, compared } = useTotalText();
  const filing = useFiling(vr.id);
  const count = useRecalculateVatReturn();
  const { open: openPanel } = useObjectPanel();
  const [asking, setAsking] = useState(false);
  /** What was due before the return was counted again here. */
  const [before, setBefore] = useState<number | null>(null);

  const steps = vatSteps(vr, checks);
  const index = Math.max(0, steps.findIndex((other) => stepKey(other) === step));
  const current = steps[index]!;
  const due = amountOf(vr, 'r5g');
  const go = (to: number) => {
    const next = steps[to];
    if (next) onStep(stepKey(next));
  };
  const digipoort = !country && isFeatureAvailable('vat-digipoort');

  const countAgain = () => {
    setBefore(due);
    count.mutate(vr, { onError: (error) => toast.error(t.accounting.vat.recalculateFailed, { description: messageOf(error) }) });
  };
  const view = viewOf(current);

  function viewOf(at: VatStep): { headline: string; detail?: string | null; actions: LeadAction[] } {
    const onward: LeadAction = { label: copy.goOn, onSelect: () => go(index + 1) };
    switch (at.kind) {
      case 'total':
        return {
          headline: total(due),
          detail: [compared(vr, all), steps.length > 2 ? null : copy.nothingOpen].filter(Boolean).join(' '),
          actions: [{ ...onward, label: copy.start }],
        };
      case 'check':
        return {
          headline: plural(at.check.count, copy.checks[at.key], getLocale()),
          detail: togetherText(at.check, copy.together, formatMoney),
          actions: [
            { label: copy.solve[at.key], onSelect: () => router.push(VAT_CHECK_TARGETS[at.key]) },
            { ...onward, label: copy.goOnWithout },
          ],
        };
      case 'euSales':
        return {
          headline: fill(copy.euSales, { amount: formatMoney(amountOf(vr, 'r3b')) }),
          detail: copy.euSalesDetail,
          actions: [onward],
        };
      case 'file':
        return {
          headline: digipoort ? copy.file : copy.fileElsewhere,
          detail: `${total(due)} ${digipoort ? copy.fileDetail : copy.fileElsewhereDetail}`,
          actions: fileActions(),
        };
      case 'done':
        return {
          headline: isFiledVatReturn(vr.status) ? copy.filed : copy.sent,
          detail: total(due),
          actions: [{ label: copy.openReturn, onSelect: () => openPanel({ type: 'vat_return', id: vr.id }) }],
        };
    }
  }

  function fileActions(): LeadAction[] {
    const blocked = canFile ? undefined : copy.mayNotFile;
    const actions: LeadAction[] = [
      digipoort
        ? { label: copy.yesFile, onSelect: filing.send, blocked }
        : { label: copy.iFiledIt, onSelect: filing.write, blocked },
    ];
    if (isQuestionsAvailable()) actions.push({ label: copy.accountantFirst, onSelect: () => setAsking(true) });
    return actions;
  }

  const recounted = before !== null && !count.isPending && before !== due ? fill(copy.recounted, { before: formatMoney(before), now: formatMoney(due) }) : null;

  return (
    <>
      <LeadIsland
        headline={view.headline}
        detail={view.detail || undefined}
        actions={view.actions}
        steps={{ index, total: steps.length, onGo: go }}
        busy={filing.pending || count.isPending}
      >
        {filing.error || recounted || (canCount && current.kind === 'check') ? (
          <div className="space-y-2 text-sm">
            {filing.error ? (
              <p role="alert" className="text-destructive">
                {filing.error}
              </p>
            ) : null}
            {recounted ? (
              <p role="status" className="text-agent-ink">
                {recounted}
              </p>
            ) : null}
            {canCount && current.kind === 'check' ? (
              <Button variant="link" size="sm" className="h-auto p-0 text-muted-foreground" onClick={countAgain}>
                {copy.countAgain}
              </Button>
            ) : null}
          </div>
        ) : null}
      </LeadIsland>
      {filing.dialog}
      {isQuestionsAvailable() ? (
        <AskQuestionDialog
          open={asking}
          onOpenChange={setAsking}
          recordType="vat_return"
          recordId={vr.id}
          defaultText={fill(copy.askText, { period: vr.periodLabel ?? '', total: total(due) })}
        />
      ) : null}
    </>
  );
}

/** "€386.00 together", or the amount alone for one. */
function togetherText(check: { count: number; amount?: string | number | null; currency?: string | null }, copy: string, money: ReturnType<typeof useWeldbooksFormat>['formatMoney']) {
  if (!check.amount) return null;
  const amount = money(check.amount, check.currency ?? undefined);
  return check.count > 1 ? fill(copy, { amount }) : amount;
}

export default function VatStepsPage({ id }: Readonly<{ id: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.vat;
  useObjectPanelUrlSync(`/weldbooks/vat/${id}/steps`);
  const { formatDate } = useWeldbooksFormat();
  const query = useVatReturn(id);
  const vr = query.data?.data;
  const checks = useVatReturnChecks(id);
  const list = useAccountingVatReturns();
  const { code, features } = useCurrentJurisdiction();
  const country = features.vatReport ? vatReportCountry(code) : null;
  const [step, setStep] = useState<string | null>(null);

  if (!isBooksAssistantAvailable()) return <EditionUnavailablePage />;
  if (query.isError && !vr) {
    return (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  // The steps depend on the checks; an edition or a failed read without them goes straight to filing.
  if (!vr || (checks.isLoading && !checks.isError)) {
    return (
      <ScreenSkeleton className="p-6">
        <SectionCardSkeleton lines={8} />
      </ScreenSkeleton>
    );
  }

  const steps = vatSteps(vr, checks.data);
  const current = steps.find((other) => stepKey(other) === step) ?? steps[0]!;
  const labels: Record<string, string> = { ...t.accounting.vat.statuses, ...t.accounting.statusLabels.vatReturn };
  const period = vr.periodLabel ?? `${formatDate(vr.periodStart)} – ${formatDate(vr.periodEnd)}`;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex min-h-[53px] shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2 border-b px-4 py-2 md:px-6">
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon="weldbooks" className="size-6" />
        </span>
        <h1 className="min-w-0 truncate text-[15px] font-medium">{t.accounting.vat.vatReturnTitle.replace('{period}', period)}</h1>
        <StatusChip tone={vatStatusTone(vr.status)}>{labels[vr.status] ?? vr.status}</StatusChip>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-72">
        <ReturnTable vr={vr} box={current.box} country={country} />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center sm:bottom-6 [&>*]:pointer-events-auto">
        <Lead vr={vr} country={country} all={list.data?.data ?? []} checks={checks.data} step={step} onStep={setStep} />
      </div>
    </div>
  );
}
