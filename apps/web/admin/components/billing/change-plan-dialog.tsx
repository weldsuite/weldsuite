'use client';

import { useRef, useState, type RefObject } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { ActionDialog, Field } from '@/components/billing/action-dialog';
import { changeWorkspacePlan, compWorkspace, uncompWorkspace, type PlanChanged } from '@/actions/plan-change';
import type { ActionResult } from '@/actions/workspaces';
import { centsToMajorUnits, formatCents, formatDay } from '@/lib/billing-format';
import type { MollieBillingAccount, PlanOption, WorkspaceBilling } from '@/lib/billing-types';
import { fill } from '@/lib/i18n';
import { mollieBillingCopy, type MollieBillingCopy } from '@/lib/mollie-billing-copy';
import {
  compFormProblem,
  compPlanOptions,
  paidFormState,
  paidPlanOptions,
  planChangeOffer,
  problemField,
  type PaidFormState,
  type PlanChangeOffer,
  type PlanFormField,
} from '@/lib/plan-change';
import {
  compProblemMessage,
  compSubmission,
  paidBlockMessage,
  paidProblemMessage,
  paidSubmission,
} from '@/lib/plan-change-copy';
import { SEAT_PRICE_CURRENCY, listSeatPrice } from '@/lib/seat-price';

/** The workspace the dialogs act on, as its page loaded it. */
export interface PlanDialogWorkspace {
  workspaceId: string;
  name: string;
  billing: WorkspaceBilling;
  /** Its Mollie billing account, or null when it has none. */
  account: MollieBillingAccount | null;
  /** Active members: the fewest seats the console offers (the server also counts open invitations). */
  inUse: number;
}

type Mode = 'paid' | 'comp';
type Copy = MollieBillingCopy;
type SeatRange = { min: number; max: number | null };
type Touched = Record<PlanFormField, boolean>;
type InputRef = RefObject<HTMLInputElement | null>;

const UNTOUCHED: Touched = { seats: false, price: false, until: false };
const ALL_TOUCHED: Touched = { seats: true, price: true, until: true };

const ERROR_IDS = {
  seats: 'plan-change-seats-error',
  price: 'plan-change-price-error',
  until: 'plan-change-until-error',
} as const;

/** `aria-describedby` for a field: its hint, and its error only while shown. */
function describedBy(hint: string, error: string | null, errorId: string): string {
  return error ? `${hint} ${errorId}` : hint;
}

/** "€20.00 per seat per month". */
function perSeatText(c: Copy, cents: number | null, interval: string): string {
  return fill(c.seatPriceDialog.perSeat, { amount: formatCents(cents, SEAT_PRICE_CURRENCY), interval });
}

/** The paid form's fields and what follows from them. */
function usePaidForm(workspace: PlanDialogWorkspace, plans: PlanOption[]) {
  const { billing, account } = workspace;
  const [planId, setPlanId] = useState(billing.planId ?? plans[0]?.id ?? '');
  const [seats, setSeats] = useState(String(Math.max(billing.purchasedSeats, 1)));
  const [price, setPrice] = useState(account?.unitAmount == null ? '' : centsToMajorUnits(account.unitAmount));

  const state = account
    ? paidFormState({ planId, seats, price, inUse: workspace.inUse }, { plans, billing, account })
    : null;
  const range: SeatRange = { min: state?.minSeats ?? Math.max(1, workspace.inUse), max: state?.maxSeats ?? null };

  const choosePlan = (next: string) => {
    setPlanId(next);
    // A new plan starts at its list price; staff type their own over it.
    const list = listSeatPrice(plans.find((p) => p.id === next), billing.subscriptionCycle);
    if (list !== null && next !== billing.planId) setPrice(centsToMajorUnits(list));
    else if (next === billing.planId && account?.unitAmount != null) setPrice(centsToMajorUnits(account.unitAmount));
  };

  return { planId, choosePlan, seats, setSeats, price, setPrice, state, range };
}

/** The comp form's fields and what follows from them. */
function useCompForm(workspace: PlanDialogWorkspace, plans: PlanOption[], withPlan: boolean, now: Date) {
  const { billing } = workspace;
  const [planId, setPlanId] = useState(
    plans.some((p) => p.id === billing.planId) ? (billing.planId ?? '') : (plans[0]?.id ?? ''),
  );
  const [seats, setSeats] = useState(String(Math.max(billing.purchasedSeats, workspace.inUse, 1)));
  const [until, setUntil] = useState(billing.comp?.endsAt ? billing.comp.endsAt.slice(0, 10) : '');

  const plan = plans.find((p) => p.id === planId) ?? null;
  const range: SeatRange = {
    min: Math.max(1, workspace.inUse),
    max: plan?.maxUsers && plan.maxUsers > 0 ? plan.maxUsers : null,
  };
  const problem = compFormProblem({ planId, seats, until, inUse: workspace.inUse, withPlan }, plans, now);

  return { planId, setPlanId, seats, setSeats, until, setUntil, range, problem, withPlan };
}

type PaidForm = ReturnType<typeof usePaidForm>;
type CompForm = ReturnType<typeof useCompForm>;

/**
 * Changes a workspace's plan (ADR BILL-021): a paid plan on Mollie at a seat
 * price of staff's own, taking effect now, or a comp (ADR BILL-011). Mount it
 * only while open.
 */
export function ChangePlanDialog({
  workspace,
  plans,
  onClose,
}: Readonly<{ workspace: PlanDialogWorkspace; plans: PlanOption[]; onClose: () => void }>) {
  const c = mollieBillingCopy();
  const d = c.planDialog;
  const now = new Date();
  const offer = planChangeOffer(workspace.billing, workspace.account, now);
  const [mode, setMode] = useState<Mode>(offer.paidBlock === null ? 'paid' : 'comp');
  const [touched, setTouched] = useState<Touched>(UNTOUCHED);
  const refs: Record<PlanFormField, InputRef> = {
    seats: useRef<HTMLInputElement>(null),
    price: useRef<HTMLInputElement>(null),
    until: useRef<HTMLInputElement>(null),
  };

  const paid = usePaidForm(workspace, paidPlanOptions(plans, workspace.billing.planId));
  const comp = useCompForm(
    workspace,
    compPlanOptions(plans, workspace.billing.planId),
    !offer.payingThroughMollie,
    now,
  );

  const refuse = (error: string, focus: PlanFormField | null): Promise<ActionResult<never>> => {
    setTouched(ALL_TOUCHED);
    if (focus) refs[focus].current?.focus();
    return Promise.resolve({ ok: false, error });
  };

  const submit = (reason: string): Promise<ActionResult<PlanChanged | null>> => {
    const { workspaceId } = workspace;
    if (mode === 'paid') {
      const send = paidSubmission(d, paid.state, offer.paidBlock, paid.range);
      if (!send.ok) return refuse(send.error, send.focus);
      return changeWorkspacePlan({ workspaceId, planId: paid.planId, seats: send.seats, unitAmount: send.unitAmount, reason });
    }
    const send = compSubmission(d, comp.problem, comp.range, comp, now);
    if (!send.ok) return refuse(send.error, send.focus);
    return compWorkspace({ workspaceId, planId: send.planId, seats: send.seats, until: send.until, reason });
  };

  const touch = (field: PlanFormField) => setTouched((t) => ({ ...t, [field]: true }));

  return (
    <ActionDialog
      title={d.title}
      description={fill(d.description, { workspace: workspace.name })}
      submitLabel={mode === 'paid' ? d.submit : d.comp.submit}
      wide
      onClose={onClose}
      onSubmit={submit}
      successMessage={(data) =>
        data ? fill(d.success, { workspace: workspace.name, plan: data.planName }) : d.comp.success
      }
    >
      <SegmentedControl
        ariaLabel={d.modeLabel}
        value={mode}
        onChange={(next) => {
          setMode(next);
          setTouched(UNTOUCHED);
        }}
        options={[
          { value: 'paid', label: d.modes.paid },
          { value: 'comp', label: d.modes.comp },
        ]}
      />
      {mode === 'paid' ? (
        <PaidSection c={c} workspace={workspace} offer={offer} form={paid} plans={plans} touched={touched} touch={touch} refs={refs} />
      ) : (
        <CompSection c={c} workspace={workspace} offer={offer} form={comp} plans={plans} touched={touched} touch={touch} refs={refs} />
      )}
    </ActionDialog>
  );
}

type SectionProps<F> = Readonly<{
  c: Copy;
  workspace: PlanDialogWorkspace;
  offer: PlanChangeOffer;
  form: F;
  plans: PlanOption[];
  touched: Touched;
  touch: (field: PlanFormField) => void;
  refs: Record<PlanFormField, InputRef>;
}>;

/** A form problem's message, once its field was touched, else null. */
function fieldError(
  field: PlanFormField,
  problemFieldName: PlanFormField | null,
  touched: Touched,
  message: () => string,
): string | null {
  return touched[field] && problemFieldName === field ? message() : null;
}

/** The paid mode: why it isn't offered, or the plan, seats and price. */
function PaidSection({ c, workspace, offer, form, plans, touched, touch, refs }: SectionProps<PaidForm>) {
  const d = c.planDialog;
  const { billing, account } = workspace;
  if (offer.paidBlock) {
    return (
      <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
        {paidBlockMessage(d, offer.paidBlock)}
      </p>
    );
  }
  const state = form.state;
  if (!state || !account) return null;

  const interval = billing.subscriptionCycle === 'yearly' ? c.intervalYear : c.intervalMonth;
  const problem = problemField(state.problem);
  const message = () => paidProblemMessage(d, state.problem ?? 'price', form.range);

  return (
    <>
      {account.unitAmount != null && (
        <p className="text-sm text-muted-foreground">
          {fill(d.current, {
            plan: billing.planName ?? '—',
            seats: billing.purchasedSeats,
            amount: perSeatText(c, account.unitAmount, interval),
          })}
        </p>
      )}
      <PlanSelect id="plan-change-plan" label={d.plan} plans={paidPlanOptions(plans, billing.planId)} value={form.planId} onChange={form.choosePlan} />
      <SeatsField
        id="plan-change-seats"
        c={c}
        range={form.range}
        value={form.seats}
        onChange={form.setSeats}
        onBlur={() => touch('seats')}
        error={fieldError('seats', problem, touched, message)}
        inputRef={refs.seats}
      />
      <PriceField
        c={c}
        state={state}
        interval={interval}
        value={form.price}
        onChange={form.setPrice}
        onBlur={() => form.price.trim() !== '' && touch('price')}
        error={fieldError('price', problem, touched, message)}
        inputRef={refs.price}
      />
      <PaidNotes c={c} workspace={workspace} free={state.cents === 0} />
    </>
  );
}

/** The price per seat, its list price and the total. */
function PriceField({
  c,
  state,
  interval,
  value,
  onChange,
  onBlur,
  error,
  inputRef,
}: Readonly<{
  c: Copy;
  state: PaidFormState;
  interval: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  error: string | null;
  inputRef: InputRef;
}>) {
  const d = c.planDialog;
  const { listPrice, cents, seats, total } = state;
  const hint = listPrice === null ? d.onRequest : fill(d.listPrice, { amount: perSeatText(c, listPrice, interval) });
  return (
    <Field label={fill(d.price, { interval })} htmlFor="plan-change-price">
      <p id="plan-change-price-hint" className="text-xs text-muted-foreground">
        {hint}
      </p>
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          id="plan-change-price"
          name="unitAmount"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          required
          placeholder={c.seatPriceDialog.amountPlaceholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          aria-invalid={error !== null}
          aria-describedby={describedBy('plan-change-price-hint', error, ERROR_IDS.price)}
        />
        {listPrice !== null && listPrice !== cents && (
          <Button type="button" variant="outline" size="sm" onClick={() => onChange(centsToMajorUnits(listPrice))}>
            {c.seatPriceDialog.useList}
          </Button>
        )}
      </div>
      {(state.plan?.flatPrice || state.plan?.priceIncludesVat) && (
        <p className="text-xs text-muted-foreground">
          {[state.plan.flatPrice && d.flatPrice, state.plan.priceIncludesVat && d.priceIncludesVat].filter(Boolean).join(' ')}
        </p>
      )}
      {total !== null && !state.plan?.flatPrice && !state.plan?.priceIncludesVat && (
        <p className="text-xs text-muted-foreground">
          {fill(c.seatPriceDialog.total, {
            seats: seats ?? 0,
            amount: formatCents(cents, SEAT_PRICE_CURRENCY),
            total: formatCents(total, SEAT_PRICE_CURRENCY),
            interval,
          })}
        </p>
      )}
      <FieldError id={ERROR_IDS.price} error={error} />
    </Field>
  );
}

/** When the change applies, what stays, and what it replaces. */
function PaidNotes({ c, workspace, free }: Readonly<{ c: Copy; workspace: PlanDialogWorkspace; free: boolean }>) {
  const d = c.planDialog;
  const { billing, account } = workspace;
  const cycle = billing.subscriptionCycle === 'yearly' ? c.scheduled.yearly : c.scheduled.monthly;
  const warning = 'font-medium text-amber-600 dark:text-amber-400';
  return (
    <div className="space-y-1.5 text-xs text-muted-foreground">
      <p>{fill(d.when, { date: formatDay(billing.currentPeriodEnd) })}</p>
      <p>{fill(d.cycleStays, { cycle: cycle.toLowerCase() })}</p>
      {free && <p className="font-medium text-foreground">{c.seatPriceDialog.free}</p>}
      {account?.scheduled && (
        <p className={warning}>{fill(d.scheduledDropped, { date: formatDay(billing.currentPeriodEnd) })}</p>
      )}
      {billing.cancelAtPeriodEnd && <p className={warning}>{d.undoesCancel}</p>}
    </div>
  );
}

/** The comp mode: the plan and seats (unless it keeps its paid plan) and the end date. */
function CompSection({ c, workspace, offer, form, plans, touched, touch, refs }: SectionProps<CompForm>) {
  const d = c.planDialog;
  const { billing, account } = workspace;
  const problem = problemField(form.problem);
  const message = () => compProblemMessage(d, form.problem ?? 'until', form.range);
  const warning = 'text-xs text-amber-600 dark:text-amber-400';
  return (
    <>
      <p className="text-sm text-muted-foreground">{d.comp.explain}</p>
      {offer.comped && <p className={warning}>{d.comp.replaces}</p>}
      {offer.dropsRenewal && (
        <p className={warning}>{fill(d.comp.dropsRenewal, { date: formatDay(account?.nextChargeAt) })}</p>
      )}
      {form.withPlan ? (
        <>
          <PlanSelect id="plan-change-comp-plan" label={d.plan} plans={compPlanOptions(plans, billing.planId)} value={form.planId} onChange={form.setPlanId} />
          <SeatsField
            id="plan-change-comp-seats"
            c={c}
            range={form.range}
            value={form.seats}
            onChange={form.setSeats}
            onBlur={() => touch('seats')}
            error={fieldError('seats', problem, touched, message)}
            inputRef={refs.seats}
          />
        </>
      ) : (
        <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {fill(d.comp.keepsPaidPlan, { plan: billing.planName ?? '—', seats: billing.purchasedSeats })}
        </p>
      )}
      <Field label={d.comp.until} htmlFor="plan-change-until">
        <p id="plan-change-until-hint" className="text-xs text-muted-foreground">
          {d.comp.untilHint}
        </p>
        <UntilInput
          value={form.until}
          onChange={form.setUntil}
          onBlur={() => touch('until')}
          error={fieldError('until', problem, touched, message)}
          inputRef={refs.until}
        />
      </Field>
    </>
  );
}

function UntilInput({
  value,
  onChange,
  onBlur,
  error,
  inputRef,
}: Readonly<{ value: string; onChange: (value: string) => void; onBlur: () => void; error: string | null; inputRef: InputRef }>) {
  return (
    <>
      <Input
        ref={inputRef}
        id="plan-change-until"
        name="until"
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={error !== null}
        aria-describedby={describedBy('plan-change-until-hint', error, ERROR_IDS.until)}
      />
      <FieldError id={ERROR_IDS.until} error={error} />
    </>
  );
}

function PlanSelect({
  id,
  label,
  plans,
  value,
  onChange,
}: Readonly<{ id: string; label: string; plans: PlanOption[]; value: string; onChange: (value: string) => void }>) {
  return (
    <Field label={label} htmlFor={id}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {plans.map((plan) => (
            <SelectItem key={plan.id} value={plan.id}>
              {plan.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** Seats, with the range the plan allows above the input. */
function SeatsField({
  id,
  c,
  range,
  value,
  onChange,
  onBlur,
  error,
  inputRef,
}: Readonly<{
  id: string;
  c: Copy;
  range: SeatRange;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  error: string | null;
  inputRef: InputRef;
}>) {
  const d = c.planDialog;
  const hintId = `${id}-hint`;
  const hint = range.max === null ? fill(d.seatsHint, { min: range.min }) : fill(d.seatsHintMax, { min: range.min, max: range.max });
  return (
    <Field label={d.seats} htmlFor={id}>
      <p id={hintId} className="text-xs text-muted-foreground">
        {hint}
      </p>
      <Input
        ref={inputRef}
        id={id}
        name="seats"
        inputMode="numeric"
        autoComplete="off"
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={error !== null}
        aria-describedby={describedBy(hintId, error, ERROR_IDS.seats)}
      />
      <FieldError id={ERROR_IDS.seats} error={error} />
    </Field>
  );
}

function FieldError({ id, error }: Readonly<{ id: string; error: string | null }>) {
  if (!error) return null;
  return (
    <p id={id} className="text-xs text-destructive">
      {error}
    </p>
  );
}

/** Ends a workspace's comp now (ADR BILL-011). Mount it only while open. */
export function EndCompDialog({
  workspace,
  onClose,
}: Readonly<{ workspace: PlanDialogWorkspace; onClose: () => void }>) {
  const d = mollieBillingCopy().planDialog.endComp;
  const paying = workspace.account !== null && workspace.account.nextChargeAt !== null;
  return (
    <ActionDialog
      title={d.title}
      description={paying ? d.descriptionPaying : d.descriptionFree}
      submitLabel={d.submit}
      destructive
      onClose={onClose}
      onSubmit={(reason) => uncompWorkspace({ workspaceId: workspace.workspaceId, reason })}
      successMessage={d.success}
    />
  );
}
