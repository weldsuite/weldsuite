/**
 * Sales → Unbilled time (edition feature `books-time-billing`): the billable WeldFlow hours not on
 * an invoice yet, and the costs of those projects, which are only taken along when ticked. Customers
 * with hours or costs on the left; on the right the selected customer's hours by project, each with a
 * checkbox (all ticked), the grouping of the invoice lines, a preview of those lines and their totals,
 * and "Create invoice" or "Add to an existing draft". An hour or a cost is invoiced once: the server
 * refuses one that is already on an invoice.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import { format } from 'date-fns';
import { ArrowLeft, Clock, Receipt } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { DatePicker } from '@weldsuite/ui/components/date-picker';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListDetailLayout } from '@weldsuite/ui/components/list-detail-layout';
import { ListSkeleton, SplitViewSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { isTimeBillingAvailable, useInvoiceFromTime, useUnbilledTime } from '@/hooks/queries/use-weldbooks-time-billing-queries';
import { errorDetails, isWeldbooksRequestError } from '@/lib/api/domains/weldbooks-banking';
import { TIME_GROUPINGS, type TimeGrouping, type UnbilledCustomer, type UnbilledProject } from '@/lib/api/domains/weldbooks-time-billing';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import {
  costKey,
  costLines,
  costsOf,
  entriesOf,
  groupTimeLines,
  hasUnratedEntries,
  lineLocale,
  previewTotals,
} from '@/lib/weldbooks/time-billing';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { CostsTable, CustomerList, DraftPickerDialog, EntriesTable, InvoicePreview, customerKey } from './unbilled-parts';

const routeApi = getRouteApi('/weldbooks/time/unbilled/');

/** An invoice takes at most this many time entries and costs (`POST /invoices/from-time`). */
const MAX_ENTRIES = 500;

/** The days of the hours to show; an open end when left out. */
interface Period {
  from?: Date;
  to?: Date;
}

/** A picked day as the API takes it. */
function dayParam(day: Date | undefined): string | undefined {
  return day ? format(day, 'yyyy-MM-dd') : undefined;
}

type UnbilledCopy = ReturnType<typeof useI18n>['t']['weldbooksContactPage']['unbilled'];

/** The toast for a refused invoice-from-time request: hours invoiced meanwhile, a bad draft or mix, or a plain failure. */
function toastInvoiceFromTimeError(error: unknown, invoiceId: string | undefined, copy: UnbilledCopy): void {
  const status = isWeldbooksRequestError(error) ? error.status : null;
  if (status === 409 && (Array.isArray(errorDetails(error)?.timeEntryIds) || Array.isArray(errorDetails(error)?.costIds))) {
    // Invoiced in the meantime: the list was refreshed by the mutation, so the hours are gone from it.
    toast.error(copy.alreadyInvoiced);
    return;
  }
  const description = error instanceof Error ? error.message : undefined;
  if (status === 400) {
    toast.error(invoiceId ? copy.badDraft : copy.mixed, { description });
    return;
  }
  toast.error(copy.createFailed, { description });
}

/** From and to: only the hours of those days are listed, so only they go on the invoice. */
function PeriodFilter({ copy, period, onChange }: Readonly<{ copy: UnbilledCopy; period: Period; onChange: (period: Period) => void }>) {
  return (
    <div role="group" aria-label={copy.period} className="flex flex-wrap items-center gap-2 pt-2">
      <DatePicker
        aria-label={copy.periodFrom}
        placeholder={copy.periodFrom}
        className="w-auto"
        date={period.from}
        onDateChange={(from) => onChange({ ...period, from })}
        disabledDays={period.to ? { after: period.to } : undefined}
      />
      <DatePicker
        aria-label={copy.periodTo}
        placeholder={copy.periodTo}
        className="w-auto"
        date={period.to}
        onDateChange={(to) => onChange({ ...period, to })}
        disabledDays={period.from ? { before: period.from } : undefined}
      />
      {period.from || period.to ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange({})}>
          {copy.periodClear}
        </Button>
      ) : null}
    </div>
  );
}

function UnbilledHeader({
  copy,
  projectId,
  customerId,
  children,
}: Readonly<{ copy: UnbilledCopy; projectId?: string; customerId?: string; children?: ReactNode }>) {
  return (
    <header className="space-y-1 border-b border-border px-4 py-4 sm:px-6">
      <h1 className="text-2xl font-semibold">{copy.title}</h1>
      <p className="text-sm text-muted-foreground">{copy.description}</p>
      {projectId ? (
        <p className="flex flex-wrap items-center gap-2 pt-1 text-sm">
          <span className="text-muted-foreground">{copy.filteredByProject}</span>
          <Link
            href={
              customerId
                ? `/weldbooks/time/unbilled?customerId=${encodeURIComponent(customerId)}`
                : '/weldbooks/time/unbilled'
            }
            className="text-primary underline-offset-2 hover:underline"
          >
            {copy.clearProject}
          </Link>
        </p>
      ) : null}
      {children}
    </header>
  );
}

/** The set with this one added, or taken out when it was in. */
function toggled(current: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(current);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** The selected customer's hours and costs, each with its checkbox. */
function CustomerWork({
  copy,
  customer,
  unchecked,
  onToggle,
  onToggleProject,
  pickedCosts,
  onToggleCost,
}: Readonly<{
  copy: UnbilledCopy;
  customer: UnbilledCustomer;
  unchecked: ReadonlySet<string>;
  onToggle: (entryId: string) => void;
  onToggleProject: (project: UnbilledProject, checked: boolean) => void;
  pickedCosts: ReadonlySet<string>;
  onToggleCost: (key: string) => void;
}>) {
  const { formatDate } = useWeldbooksFormat();
  const entries = entriesOf(customer);
  const selected = entries.filter((entry) => !unchecked.has(entry.id)).length;
  const earliest = entries.map((entry) => entry.date).sort((a, b) => a.localeCompare(b))[0];
  return (
    <>
      <div>
        <h2 className="text-lg font-semibold">{customer.customer.name}</h2>
        {earliest ? (
          <p className="text-sm text-muted-foreground">{copy.since.replace('{date}', formatDate(earliest))}</p>
        ) : null}
      </div>
      {entries.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {copy.selectedOf.replace('{selected}', String(selected)).replace('{total}', String(entries.length))}
          </p>
          <EntriesTable customer={customer} unchecked={unchecked} onToggle={onToggle} onToggleProject={onToggleProject} />
        </>
      ) : null}
      {costsOf(customer).length > 0 ? <CostsTable customer={customer} picked={pickedCosts} onToggle={onToggleCost} /> : null}
    </>
  );
}

export default function UnbilledTimePage() {
  const { t } = useI18n();
  const copy = t.weldbooksContactPage.unbilled;
  const { can } = usePermissions();
  const { customerId, projectId } = routeApi.useSearch();
  const { open: openPanel } = useObjectPanel();
  // The new draft opens as a panel over this page, deep-linked with `?stack=`.
  useObjectPanelUrlSync('/weldbooks/time/unbilled');
  const { entity } = useWeldbooksFormat();
  // The server writes the lines in the entity's language, not the reader's.
  const entityLocale = entity?.locale;

  // Reading it takes invoices and time, and making an invoice of it takes both too: without them nothing is asked.
  const allowed = can('invoices:create') && can('time:read');
  const [period, setPeriod] = useState<Period>({});
  const query = useUnbilledTime(
    { projectId, from: dayParam(period.from), to: dayParam(period.to) },
    { enabled: allowed },
  );
  const customers = useMemo(() => query.data ?? [], [query.data]);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const selected =
    customers.find((customer) => customerKey(customer) === pickedKey) ??
    customers.find((customer) => customer.customer.contactId === customerId) ??
    customers[0] ??
    null;

  // On a phone the list and the hours take turns: the hours show once a customer is picked.
  const [showDetail, setShowDetail] = useState(Boolean(customerId));
  const [grouping, setGrouping] = useState<TimeGrouping>('task');
  // The hours left out: every hour is in until the person unticks it.
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  // The costs taken along: none until the person ticks one.
  const [pickedCosts, setPickedCosts] = useState<ReadonlySet<string>>(new Set());
  const [draftOpen, setDraftOpen] = useState(false);
  const make = useInvoiceFromTime(selected?.customer.contactId);

  const entries = useMemo(() => (selected ? entriesOf(selected) : []), [selected]);
  const chosen = useMemo(() => entries.filter((entry) => !unchecked.has(entry.id)), [entries, unchecked]);
  const costs = useMemo(() => (selected ? costsOf(selected) : []), [selected]);
  const chosenCosts = useMemo(() => costs.filter((cost) => pickedCosts.has(costKey(cost))), [costs, pickedCosts]);
  const chosenCount = chosen.length + chosenCosts.length;
  const lines = useMemo(() => {
    const locale = lineLocale(entityLocale);
    return [...groupTimeLines(chosen, grouping, locale), ...costLines(chosenCosts, locale)];
  }, [chosen, chosenCosts, grouping, entityLocale]);
  const totals = useMemo(() => previewTotals(lines), [lines]);

  if (!isTimeBillingAvailable()) return <EditionUnavailablePage />;

  const select = (key: string) => {
    setPickedKey(key);
    setShowDetail(true);
    setUnchecked(new Set());
    setPickedCosts(new Set());
  };
  const toggleProject = (project: UnbilledProject, checked: boolean) =>
    setUnchecked((current) => {
      const next = new Set(current);
      for (const entry of project.entries) {
        if (checked) next.delete(entry.id);
        else next.add(entry.id);
      }
      return next;
    });

  const submit = (invoiceId?: string) => {
    if (!selected || chosenCount === 0) return;
    make.mutate(
      {
        timeEntryIds: chosen.map((entry) => entry.id),
        ...(chosenCosts.length > 0 ? { costs: chosenCosts.map(({ source, id }) => ({ source, id })) } : {}),
        grouping,
        ...(invoiceId ? { invoiceId } : {}),
      },
      {
        onSuccess: (invoice) => {
          setDraftOpen(false);
          setUnchecked(new Set());
          setPickedCosts(new Set());
          toast.success(invoiceId ? copy.appended : copy.created, {
            action: { label: copy.openDraft, onClick: () => openPanel({ type: 'invoice', id: invoice.id }) },
          });
          openPanel({ type: 'invoice', id: invoice.id });
        },
        onError: (error) => {
          setDraftOpen(false);
          toastInvoiceFromTimeError(error, invoiceId, copy);
        },
      },
    );
  };

  const header = (
    <UnbilledHeader copy={copy} projectId={projectId} customerId={customerId}>
      {allowed ? <PeriodFilter copy={copy} period={period} onChange={setPeriod} /> : null}
    </UnbilledHeader>
  );

  let body;
  if (!allowed) {
    body = <EmptyState icon={Clock} title={copy.noPermission} className="m-6" />;
  } else if (query.isLoading) {
    body = <SplitViewSkeleton listWidth={320} list={<ListSkeleton rows={8} lines={2} />} />;
  } else if (query.isError) {
    body = (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  } else if (customers.length === 0 || !selected) {
    body = <EmptyState icon={Clock} title={copy.empty} description={copy.emptyDescription} className="m-6" />;
  } else {
    const tooMany = chosenCount > MAX_ENTRIES;
    body = (
      <ListDetailLayout
        listWidth={320}
        isDetailSelected={showDetail}
        list={<CustomerList customers={customers} selectedKey={customerKey(selected)} onSelect={select} />}
        detailClassName="@container overflow-y-auto"
      >
        <div className="mx-auto grid max-w-6xl gap-6 p-4 sm:p-6 @4xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4">
            <Button type="button" variant="ghost" size="sm" className="-ml-2 md:hidden" onClick={() => setShowDetail(false)}>
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden />
              {copy.customersLabel}
            </Button>
            <CustomerWork
              copy={copy}
              customer={selected}
              unchecked={unchecked}
              onToggle={(entryId) => setUnchecked((current) => toggled(current, entryId))}
              onToggleProject={toggleProject}
              pickedCosts={pickedCosts}
              onToggleCost={(key) => setPickedCosts((current) => toggled(current, key))}
            />
          </div>

          <aside className="min-w-0 space-y-4 @4xl:sticky @4xl:top-4 @4xl:self-start">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{copy.grouping}</p>
              <SegmentedControl
                variant="chips"
                ariaLabel={copy.grouping}
                value={grouping}
                onChange={setGrouping}
                options={TIME_GROUPINGS.map((value) => ({ value, label: copy.groupings[value] }))}
              />
            </div>
            <InvoicePreview
              lines={lines}
              totals={totals}
              currency={selected.currency}
              hasUnrated={hasUnratedEntries(chosen)}
            />
            {tooMany ? <p className="text-xs text-destructive">{copy.tooMany}</p> : null}
            <div className="flex flex-col gap-2">
              <Button type="button" disabled={chosenCount === 0 || tooMany || make.isPending} onClick={() => submit()}>
                <Receipt className="mr-1 h-4 w-4" aria-hidden />
                {make.isPending ? copy.creating : copy.createInvoice}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={chosenCount === 0 || tooMany || make.isPending}
                onClick={() => setDraftOpen(true)}
              >
                {copy.addToDraft}
              </Button>
            </div>
          </aside>
        </div>

        <DraftPickerDialog
          open={draftOpen}
          onOpenChange={setDraftOpen}
          contactId={selected.customer.contactId}
          currency={selected.currency}
          pending={make.isPending}
          onPick={(invoiceId) => submit(invoiceId)}
        />
      </ListDetailLayout>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {header}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}
