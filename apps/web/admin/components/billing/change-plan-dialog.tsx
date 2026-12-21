'use client';

import { useRef, useState } from 'react';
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
import { mollieBillingCopy } from '@/lib/mollie-billing-copy';
import {
  compFormProblem,
  compPlanOptions,
  paidFormState,
  paidPlanOptions,
  parseSeats,
  parseUntil,
  planChangeOffer,
} from '@/lib/plan-change';
import { compProblemMessage, paidBlockMessage, paidProblemMessage } from '@/lib/plan-change-copy';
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

const ERROR_IDS = {
  seats: 'plan-change-seats-error',
  price: 'plan-change-price-error',
  until: 'plan-change-until-error',
} as const;

/** `aria-describedby` for a field: its hint, and its error only while shown. */
function describedBy(hint: string | null, error: string | null, errorId: string): string | undefined {
  const ids = [hint, error ? errorId : null].filter(Boolean);
  return ids.length ? ids.join(' ') : undefined;
}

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
  const { billing, account } = workspace;
  const now = new Date();
  const offer = planChangeOffer(billing, account, now);
  const [mode, setMode] = useState<Mode>(offer.paidBlock === null ? 'paid' : 'comp');
  const interval = billing.subscriptionCycle === 'yearly' ? c.intervalYear : c.intervalMonth;
  const cycleLabel = billing.subscriptionCycle === 'yearly' ? c.scheduled.yearly : c.scheduled.monthly;

  const paidPlans = paidPlanOptions(plans, billing.planId);
  const compPlans = compPlanOptions(plans, billing.planId);

  // ── paid ──
  const [planId, setPlanId] = useState(billing.planId ?? paidPlans[0]?.id ?? '');
  const [seats, setSeats] = useState(String(Math.max(billing.purchasedSeats, 1)));
  const [price, setPrice] = useState(account?.unitAmount == null ? '' : centsToMajorUnits(account.unitAmount));
  const [touched, setTouched] = useState({ seats: false, price: false, until: false });
  const seatsInput = useRef<HTMLInputElement>(null);
  const priceInput = useRef<HTMLInputElement>(null);
  const untilInput = useRef<HTMLInputElement>(null);

  const paid = account
    ? paidFormState({ planId, seats, price, inUse: workspace.inUse }, { plans: paidPlans, billing, account })
    : null;
  const paidProblem = paid?.problem ?? null;
  const range = { min: paid?.minSeats ?? Math.max(1, workspace.inUse), max: paid?.maxSeats ?? null };
  const seatProblem =
    paidProblem === 'seats' || paidProblem === 'too_few_seats' || paidProblem === 'too_many_seats' ? paidProblem : null;
  const priceProblem = paidProblem === 'price' || paidProblem === 'price_too_high' ? paidProblem : null;
  const seatsError = touched.seats && seatProblem ? paidProblemMessage(d, seatProblem, range) : null;
  const priceError = touched.price && priceProblem ? paidProblemMessage(d, priceProblem, range) : null;
  const perSeat = (cents: number | null) =>
    fill(c.seatPriceDialog.perSeat, { amount: formatCents(cents, SEAT_PRICE_CURRENCY), interval });

  const choosePlan = (next: string) => {
    setPlanId(next);
    // A new plan starts at its list price; staff type their own over it.
    const list = listSeatPrice(paidPlans.find((p) => p.id === next), billing.subscriptionCycle);
    if (list !== null && next !== billing.planId) setPrice(centsToMajorUnits(list));
    else if (next === billing.planId && account?.unitAmount != null) setPrice(centsToMajorUnits(account.unitAmount));
  };

  // ── comp ──
  const withPlan = !offer.payingThroughMollie;
  const [compPlanId, setCompPlanId] = useState(
    compPlans.some((p) => p.id === billing.planId) ? (billing.planId ?? '') : (compPlans[0]?.id ?? ''),
  );
  const [compSeats, setCompSeats] = useState(String(Math.max(billing.purchasedSeats, workspace.inUse, 1)));
  const [until, setUntil] = useState(billing.comp?.endsAt ? billing.comp.endsAt.slice(0, 10) : '');
  const compPlan = compPlans.find((p) => p.id === compPlanId) ?? null;
  const compRange = {
    min: Math.max(1, workspace.inUse),
    max: compPlan?.maxUsers && compPlan.maxUsers > 0 ? compPlan.maxUsers : null,
  };
  const compProblem = compFormProblem(
    { planId: compPlanId, seats: compSeats, until, inUse: workspace.inUse, withPlan },
    compPlans,
    now,
  );
  const compSeatProblem =
    compProblem === 'seats' || compProblem === 'too_few_seats' || compProblem === 'too_many_seats' ? compProblem : null;
  const compSeatsError = touched.seats && compSeatProblem ? compProblemMessage(d, compSeatProblem, compRange) : null;
  const untilError = touched.until && compProblem === 'until' ? compProblemMessage(d, 'until', compRange) : null;

  const refuse = (message: string, focus: HTMLInputElement | null): Promise<ActionResult<never>> => {
    setTouched({ seats: true, price: true, until: true });
    focus?.focus();
    return Promise.resolve({ ok: false, error: message });
  };

  const submit = (reason: string): Promise<ActionResult<PlanChanged | null>> => {
    if (mode === 'paid') {
      if (!paid || offer.paidBlock) return refuse(paidBlockMessage(d, offer.paidBlock ?? 'not_paying'), null);
      if (paid.problem || paid.seats === null || paid.cents === null) {
        const problem = paid.problem ?? 'price';
        const focus = seatProblem ? seatsInput.current : priceProblem ? priceInput.current : null;
        return refuse(paidProblemMessage(d, problem, range), focus);
      }
      return changeWorkspacePlan({
        workspaceId: workspace.workspaceId,
        planId,
        seats: paid.seats,
        unitAmount: paid.cents,
        reason,
      });
    }
    if (compProblem) {
      const focus = compSeatProblem ? seatsInput.current : compProblem === 'until' ? untilInput.current : null;
      return refuse(compProblemMessage(d, compProblem, compRange), focus);
    }
    return compWorkspace({
      workspaceId: workspace.workspaceId,
      planId: withPlan ? compPlanId : null,
      seats: withPlan ? parseSeats(compSeats) : null,
      until: until.trim() === '' ? null : parseUntil(until, now),
      reason,
    });
  };

  const scheduled = account?.scheduled;
  const currentSummary =
    account?.unitAmount != null
      ? fill(d.current, {
          plan: billing.planName ?? '—',
          seats: billing.purchasedSeats,
          amount: perSeat(account.unitAmount),
        })
      : null;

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
          setTouched({ seats: false, price: false, until: false });
        }}
        options={[
          { value: 'paid', label: d.modes.paid },
          { value: 'comp', label: d.modes.comp },
        ]}
      />

      {mode === 'paid' && offer.paidBlock && (
        <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {paidBlockMessage(d, offer.paidBlock)}
        </p>
      )}

      {mode === 'paid' && !offer.paidBlock && paid && account && (
        <>
          {currentSummary && <p className="text-sm text-muted-foreground">{currentSummary}</p>}

          <Field label={d.plan} htmlFor="plan-change-plan">
            <Select value={planId} onValueChange={choosePlan}>
              <SelectTrigger id="plan-change-plan" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {paidPlans.map((plan) => (
                  <SelectItem key={plan.id} value={plan.id}>
                    {plan.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label={d.seats} htmlFor="plan-change-seats">
            <p id="plan-change-seats-hint" className="text-xs text-muted-foreground">
              {range.max === null
                ? fill(d.seatsHint, { min: range.min })
                : fill(d.seatsHintMax, { min: range.min, max: range.max })}
            </p>
            <Input
              ref={seatsInput}
              id="plan-change-seats"
              name="seats"
              inputMode="numeric"
              autoComplete="off"
              required
              value={seats}
              onChange={(e) => setSeats(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, seats: true }))}
              aria-invalid={seatsError !== null}
              aria-describedby={describedBy('plan-change-seats-hint', seatsError, ERROR_IDS.seats)}
            />
            {seatsError && (
              <p id={ERROR_IDS.seats} className="text-xs text-destructive">
                {seatsError}
              </p>
            )}
          </Field>

          <Field label={fill(d.price, { interval })} htmlFor="plan-change-price">
            <p id="plan-change-price-hint" className="text-xs text-muted-foreground">
              {paid.listPrice === null
                ? d.onRequest
                : fill(d.listPrice, { amount: perSeat(paid.listPrice) })}
            </p>
            <div className="flex items-center gap-2">
              <Input
                ref={priceInput}
                id="plan-change-price"
                name="unitAmount"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                required
                placeholder={c.seatPriceDialog.amountPlaceholder}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, price: price.trim() !== '' || t.price }))}
                aria-invalid={priceError !== null}
                aria-describedby={describedBy('plan-change-price-hint', priceError, ERROR_IDS.price)}
              />
              {paid.listPrice !== null && paid.listPrice !== paid.cents && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => paid.listPrice !== null && setPrice(centsToMajorUnits(paid.listPrice))}
                >
                  {c.seatPriceDialog.useList}
                </Button>
              )}
            </div>
            {paid.total !== null && paid.seats !== null && paid.cents !== null && (
              <p className="text-xs text-muted-foreground">
                {fill(c.seatPriceDialog.total, {
                  seats: paid.seats,
                  amount: formatCents(paid.cents, SEAT_PRICE_CURRENCY),
                  total: formatCents(paid.total, SEAT_PRICE_CURRENCY),
                  interval,
                })}
              </p>
            )}
            {priceError && (
              <p id={ERROR_IDS.price} className="text-xs text-destructive">
                {priceError}
              </p>
            )}
          </Field>

          <div className="space-y-1.5 text-xs text-muted-foreground">
            <p>{fill(d.when, { date: formatDay(billing.currentPeriodEnd) })}</p>
            <p>{fill(d.cycleStays, { cycle: cycleLabel.toLowerCase() })}</p>
            {paid.cents === 0 && <p className="font-medium text-foreground">{c.seatPriceDialog.free}</p>}
            {scheduled && (
              <p className="font-medium text-amber-600 dark:text-amber-400">
                {fill(d.scheduledDropped, { date: formatDay(billing.currentPeriodEnd) })}
              </p>
            )}
            {billing.cancelAtPeriodEnd && (
              <p className="font-medium text-amber-600 dark:text-amber-400">{d.undoesCancel}</p>
            )}
          </div>
        </>
      )}

      {mode === 'comp' && (
        <>
          <p className="text-sm text-muted-foreground">{d.comp.explain}</p>
          {offer.comped && <p className="text-xs text-amber-600 dark:text-amber-400">{d.comp.replaces}</p>}

          {withPlan ? (
            <>
              <Field label={d.plan} htmlFor="plan-change-comp-plan">
                <Select value={compPlanId} onValueChange={setCompPlanId}>
                  <SelectTrigger id="plan-change-comp-plan" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {compPlans.map((plan) => (
                      <SelectItem key={plan.id} value={plan.id}>
                        {plan.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field label={d.seats} htmlFor="plan-change-comp-seats">
                <p id="plan-change-comp-seats-hint" className="text-xs text-muted-foreground">
                  {compRange.max === null
                    ? fill(d.seatsHint, { min: compRange.min })
                    : fill(d.seatsHintMax, { min: compRange.min, max: compRange.max })}
                </p>
                <Input
                  ref={seatsInput}
                  id="plan-change-comp-seats"
                  name="seats"
                  inputMode="numeric"
                  autoComplete="off"
                  required
                  value={compSeats}
                  onChange={(e) => setCompSeats(e.target.value)}
                  onBlur={() => setTouched((t) => ({ ...t, seats: true }))}
                  aria-invalid={compSeatsError !== null}
                  aria-describedby={describedBy('plan-change-comp-seats-hint', compSeatsError, ERROR_IDS.seats)}
                />
                {compSeatsError && (
                  <p id={ERROR_IDS.seats} className="text-xs text-destructive">
                    {compSeatsError}
                  </p>
                )}
              </Field>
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
            <Input
              ref={untilInput}
              id="plan-change-until"
              name="until"
              type="date"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, until: true }))}
              aria-invalid={untilError !== null}
              aria-describedby={describedBy('plan-change-until-hint', untilError, ERROR_IDS.until)}
            />
            {untilError && (
              <p id={ERROR_IDS.until} className="text-xs text-destructive">
                {untilError}
              </p>
            )}
          </Field>
        </>
      )}
    </ActionDialog>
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
