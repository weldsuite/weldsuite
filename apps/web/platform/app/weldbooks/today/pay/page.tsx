/**
 * This week's bills, paid with a yes (edition feature `books-assistant`): the
 * bills fill the screen with who says yes to each, and WeldAgent leads
 * through them. A supplier who gets a lot in one go needs a second person, as
 * the entity set it; the rest does not wait for that. Nothing is paid here:
 * a yes makes the file for the bank.
 */
import { useState } from 'react';
import { Check, Circle } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { batchErrorMessage } from '@/app/weldbooks/purchases/pay/pay-model';
import { downloadBatchFile } from '@/app/weldbooks/purchases/pay/download-batch-file';
import { payableAccounts } from '@/app/weldbooks/purchases/pay/payable-accounts';
import { useSupplierIbans } from '@/app/weldbooks/purchases/pay/use-supplier-ibans';
import { AppIcon } from '@/components/app-icon';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { RecordLink } from '@/components/object-panel/record-link';
import { LeadIsland, type LeadAction } from '@/components/weldagent/work/lead-island';
import { useAccountingBankAccounts } from '@/hooks/queries/use-accounting-queries';
import { isBooksAssistantAvailable, useAssistantSettings } from '@/hooks/queries/use-weldbooks-assistant-queries';
import {
  isSepaBatchesAvailable,
  useApprovePaymentBatch,
  useCancelPaymentBatch,
  useCreatePaymentBatch,
  usePayableEurBills,
  usePaymentBatches,
  usePendingBillMap,
} from '@/hooks/queries/use-weldbooks-receipts-queries';
import { useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import type { AssistantSettings } from '@/lib/api/domains/weldbooks-assistant';
import type { PaymentBatch } from '@/lib/api/domains/weldbooks-receipts';
import { useUser } from '@/lib/auth';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { fill } from '../question-model';
import { dueThisWeek, payRows, payStepKey, paySteps, splitForTwo, type PayRow, type PayStep } from './pay-steps';

const COLUMNS =
  'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 px-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7rem_minmax(0,1fr)] md:px-6';

/** First names of the members, and "a second person" for one nobody named. */
function useNames() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.pay;
  const { data } = useWorkspaceMembers();
  const members: Array<{ userId?: string; name?: string }> = data?.data ?? [];
  return (userId: string | null) => {
    const name = userId ? members.find((member) => member.userId === userId)?.name?.trim() : null;
    return name ? name.split(/\s+/)[0]! : copy.someone;
  };
}

/** Who is asked for the second yes, in words. */
function useSecondPerson(settings: AssistantSettings | undefined, userId: string | null) {
  const nameOf = useNames();
  const others = (settings?.secondPeople ?? []).filter((id) => id !== userId);
  return others.length === 1 ? nameOf(others[0]!) : nameOf(null);
}

function YesFrom({ yes, second }: Readonly<{ yes: PayRow['yes']; second: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.pay;
  const nameOf = useNames();
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      {yes.map((person, index) => (
        <span key={person.userId ?? `second-${index}`} className={cn('inline-flex items-center gap-1.5', !person.said && 'text-muted-foreground')}>
          {person.said ? <Check className="size-4" aria-hidden="true" /> : <Circle className="size-3.5" aria-hidden="true" />}
          <span className="sr-only">{person.said ? copy.saidYes : copy.notYet}</span>
          {person.userId ? nameOf(person.userId) : second}
        </span>
      ))}
    </span>
  );
}

function BillRows({ rows, current, second }: Readonly<{ rows: readonly PayRow[]; current: string; second: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.pay;
  const { formatMoney } = useWeldbooksFormat();
  if (rows.length === 0) return null;
  return (
    <>
      <div aria-hidden="true" className={cn(COLUMNS, 'sticky top-0 z-20 border-b bg-muted py-2 text-xs font-medium text-muted-foreground')}>
        <span>{copy.columns.who}</span>
        <span className="hidden sm:block">{copy.columns.bill}</span>
        <span className="text-right">{copy.columns.amount}</span>
        <span className="hidden sm:block">{copy.columns.yes}</span>
      </div>
      <ul aria-label={copy.title}>
        {rows.map((row) => {
          const active = row.step === current;
          return (
            <li
              key={row.billId}
              aria-current={active || undefined}
              className={cn(COLUMNS, 'border-b py-3 text-sm', active ? 'bg-agent-soft' : 'text-muted-foreground')}
            >
              <span className="min-w-0 truncate font-medium text-foreground">{row.who}</span>
              <span className="hidden min-w-0 sm:block">
                <RecordLink type="bill" id={row.billId} label={row.number || copy.columns.bill} />
              </span>
              <span className="text-right tabular-nums">{formatMoney(row.amount, 'EUR')}</span>
              <span className="col-span-2 pt-1 sm:col-span-1 sm:pt-0">
                <YesFrom yes={row.yes} second={second} />
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** The suppliers of a batch, as a sentence says them. */
function suppliersOf(batch: PaymentBatch): string {
  const names = [...new Set(batch.bills.map((bill) => bill.contactName).filter((name): name is string => Boolean(name)))];
  return new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(names);
}

function usePaying(from: number | null) {
  const { t } = useI18n();
  const errors = t.weldbooksReceipts.pay.errors;
  const { today } = useWeldbooksFormat();
  const accounts = useAccountingBankAccounts();
  const create = useCreatePaymentBatch();
  const account = payableAccounts(accounts.data?.data ?? [])[0];
  const [error, setError] = useState<string | null>(null);
  const pay = async (bills: Parameters<typeof splitForTwo>[0]) => {
    if (!account) return;
    setError(null);
    const { alone, two } = splitForTwo(bills, from);
    try {
      for (const group of [alone, two]) {
        if (group.length === 0) continue;
        await create.mutateAsync({ bankAccountId: account.id, billIds: group.map((bill) => bill.id), executionDate: today() });
      }
    } catch (failure) {
      setError(batchErrorMessage(failure, errors));
    }
  };
  return { pay, account, accountsLoaded: Boolean(accounts.data), pending: create.isPending, error };
}

function Lead({
  steps,
  index,
  settings,
  second,
  onStep,
}: Readonly<{
  steps: readonly PayStep[];
  index: number;
  settings: AssistantSettings | undefined;
  second: string;
  onStep: (key: string) => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.pay;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const router = useRouter();
  const nameOf = useNames();
  const from = settings?.twoPeopleFrom ?? null;
  const paying = usePaying(from);
  const approve = useApprovePaymentBatch();
  const cancel = useCancelPaymentBatch();
  const canDownload = useCan('banking:manage');
  const canCancel = useCan('banking:create');
  const step = steps[index]!;
  const failed = () => toast.error(copy.failed);

  function payView(bills: Extract<PayStep, { kind: 'pay' }>['bills']) {
    const { two } = splitForTwo(bills, from);
    const total = bills.reduce((sum, bill) => sum + Math.round(Number(bill.balanceDue ?? 0) * 100), 0) / 100;
    const names = [...new Set(two.map((bill) => bill.contactName ?? ''))].join(', ');
    const together = fill(copy.together, { amount: formatMoney(total, 'EUR'), account: paying.account?.name ?? '' });
    const noAccount = paying.accountsLoaded && !paying.account ? t.weldbooksReceipts.pay.noAccounts : undefined;
    return {
      headline: plural(bills.length, copy.ready, getLocale()),
      detail: two.length > 0 ? `${together} ${fill(copy.needsTwo, { supplier: names, amount: formatMoney(from ?? 0, 'EUR'), person: second })}` : together,
      actions: [
        { label: copy.yesPay, onSelect: () => void paying.pay(bills), blocked: noAccount },
        { label: copy.choose, onSelect: () => router.push('/weldbooks/purchases/pay') },
      ],
    };
  }

  function view(): { headline: string; detail?: string; actions: LeadAction[] } {
    if (step.kind === 'pay') return payView(step.bills);
    if (step.kind === 'done') {
      return { headline: copy.done, detail: copy.doneDetail, actions: [{ label: copy.backToToday, onSelect: () => router.push('/weldbooks/today') }] };
    }
    const { batch } = step;
    const amount = formatMoney(batch.totalAmount, 'EUR');
    const stop: LeadAction = { label: copy.stop, onSelect: () => cancel.mutate(batch.id, { onError: failed }) };
    if (step.kind === 'approve') {
      return {
        headline: fill(copy.asks, { person: nameOf(batch.createdBy), supplier: suppliersOf(batch), amount }),
        detail: copy.asksDetail,
        actions: [{ label: copy.yesToo, onSelect: () => approve.mutate(batch.id, { onError: failed }) }, ...(canCancel ? [{ ...stop, label: copy.no }] : [])],
      };
    }
    if (step.kind === 'waiting' && settings?.secondPeople?.length === 0) {
      return {
        headline: fill(copy.nobody, { supplier: suppliersOf(batch), amount }),
        detail: copy.nobodyDetail,
        actions: canCancel ? [{ ...stop, plain: true }] : [],
      };
    }
    if (step.kind === 'waiting') {
      return {
        headline: fill(copy.asked, { person: second, supplier: suppliersOf(batch), amount }),
        detail: copy.askedDetail,
        actions: canCancel ? [{ ...stop, plain: true }] : [],
      };
    }
    return {
      headline: plural(batch.paymentCount, copy.file, getLocale()).replace('{amount}', amount),
      detail: fill(copy.fileDetail, { date: formatDate(batch.executionDate) }),
      actions: [
        {
          label: t.weldbooksReceipts.pay.download,
          onSelect: () => void downloadBatchFile(batch).catch(() => toast.error(t.weldbooksReceipts.pay.downloadFailed)),
          blocked: canDownload ? undefined : copy.mayNotDownload,
        },
        ...(canCancel ? [stop] : []),
      ],
    };
  }

  const shown = view();
  return (
    <LeadIsland
      headline={shown.headline}
      detail={shown.detail}
      actions={shown.actions}
      steps={steps.length > 1 ? { index, total: steps.length, onGo: (to) => steps[to] && onStep(payStepKey(steps[to])) } : undefined}
      busy={paying.pending || approve.isPending || cancel.isPending}
    >
      {paying.error ? (
        <p role="alert" className="text-sm text-destructive">
          {paying.error}
        </p>
      ) : null}
    </LeadIsland>
  );
}

export default function PayTogetherPage() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.pay;
  useObjectPanelUrlSync('/weldbooks/today/pay');
  const { user } = useUser();
  const { today } = useWeldbooksFormat();
  const mayPay = useCan('banking:create');
  const mayApprove = useCan('banking:manage');
  const bills = usePayableEurBills();
  const batches = usePaymentBatches();
  const pending = usePendingBillMap();
  const settings = useAssistantSettings();
  const ibans = useSupplierIbans(bills.data ?? []);
  const userId = user?.id ?? null;
  const second = useSecondPerson(settings.data, userId);
  const [chosen, setChosen] = useState<string | null>(null);

  if (!isBooksAssistantAvailable() || !isSepaBatchesAvailable()) return <EditionUnavailablePage />;
  if ((bills.isError && !bills.data) || (batches.isError && !batches.data)) {
    return (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void Promise.all([bills.refetch(), batches.refetch()])} />
      </div>
    );
  }
  if (!bills.data || !batches.data || settings.isLoading) {
    return (
      <ScreenSkeleton className="p-6">
        <SectionCardSkeleton lines={5} />
      </ScreenSkeleton>
    );
  }

  const steps = paySteps({
    batches: batches.data.data,
    bills: dueThisWeek(bills.data, today(), pending, ibans),
    userId,
    mayApprove,
    mayPay,
  });
  const index = Math.max(0, steps.findIndex((step) => payStepKey(step) === chosen));
  const rows = payRows(steps, settings.data?.twoPeopleFrom ?? null, userId);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex min-h-[53px] shrink-0 items-center gap-2.5 border-b px-4 py-2 md:px-6">
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon="weldbooks" className="size-6" />
        </span>
        <h1 className="min-w-0 truncate text-[15px] font-medium">{copy.title}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-72">
        <BillRows rows={rows} current={payStepKey(steps[index]!)} second={second} />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center sm:bottom-6 [&>*]:pointer-events-auto">
        <Lead steps={steps} index={index} settings={settings.data} second={second} onStep={setChosen} />
      </div>
    </div>
  );
}
