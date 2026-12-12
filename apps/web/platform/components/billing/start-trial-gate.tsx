/**
 * StartTrialGate: the full-screen "Start your 14-day free trial" screen.
 *
 * A new workspace has no plan. While `GET /billing/subscription` answers
 * `trialAvailable: true` the whole app is blocked behind this screen (wired in
 * `WorkspaceLockGate`, so `/auth`, `/onboarding`, `/invite` and the other
 * minimal routes still bypass it). An owner or admin picks Starter or
 * Business, a cycle and the seats, and adds a payment method through Mollie:
 * a card, iDEAL or Bancontact (a EUR 0.02 payment that saves a mandate and is
 * refunded, `POST /billing/trial`). Nothing is charged for the trial; the
 * payment method is charged when it ends.
 *
 * The same component shows the other screens of that flow: waiting for the
 * webhook after Mollie sends the browser back, and a retry when the payment
 * step failed. What it shows is decided in `trial-gate.ts`.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { cn } from '@weldsuite/ui/lib/utils';
import { useOrganization } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { formatDate } from '@/lib/utils';
import { apiErrorCode } from '@/lib/partner/api-errors';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import { useBillingPlans, useStartTrial } from '@/hooks/queries/use-billing-queries';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { annualSavingSummary } from '@/components/settings/plan-features';
import { formatPlanPrice } from '@/components/settings/plan-pricing';
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import { billingDetailsFromSettings, type WorkspaceBillingSettings } from '@/app/settings/billing/billing-details';
import type { BillingSubscriptionResponse } from '@/lib/api/domains/billing';
import type { Billing } from '@/lib/api/types/apps/billing.types';
import {
  DEFAULT_TRIAL_DAYS,
  defaultTrialPlan,
  defaultTrialSeats,
  trialChargeDate,
  trialFirstCharge,
  trialPlanOptions,
  trialSeatPrice,
  type TrialCycle,
  type TrialGateView,
} from './trial-gate';

const planCurrency = (plan: Billing.BillingPlan) => plan.currency || 'USD';

interface StartTrialGateProps {
  view: Exclude<TrialGateView, 'none'>;
  subscription: BillingSubscriptionResponse;
  /** Leaves the failed screen for the plan choice. */
  onTryAgain: () => void;
  /** Checks again after the wait for the webhook ran out. */
  onCheckAgain: () => void;
}

export function StartTrialGate({ view, subscription, onTryAgain, onCheckAgain }: Readonly<StartTrialGateProps>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const trialDays = subscription.trialDays ?? DEFAULT_TRIAL_DAYS;

  // A screen change moves the focus to its heading, so a keyboard or screen reader user starts there.
  useEffect(() => {
    headingRef.current?.focus();
  }, [view]);

  return (
    // The gate replaces the whole shell, so this is the page, not a dialog over
    // it. It stays below the dialog layer (z-50): the billing details dialog it
    // opens, and the step-up and usage dialogs, have to show over it.
    <main
      aria-labelledby="start-trial-heading"
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-background p-4 sm:items-center"
    >
      <Card className="my-4 w-full max-w-xl">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <CalendarClock className="h-6 w-6 text-primary" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">
            <h1 id="start-trial-heading" ref={headingRef} tabIndex={-1} className="outline-none">
              {headingFor(view, ts, trialDays, format)}
            </h1>
          </CardTitle>
          <GateDescription view={view} subscription={subscription} />
        </CardHeader>
        <CardContent className="space-y-4">
          {view === 'choose' && <ChooseTrialForm subscription={subscription} trialDays={trialDays} />}
          {view === 'ask-owner' && (
            <>
              <p className="text-center text-sm text-muted-foreground">{ts.askOwner}</p>
              <DeletionNote subscription={subscription} />
            </>
          )}
          {view === 'starting' && (
            <div className="flex flex-col items-center gap-3 py-4">
              <PageLoader fullScreen={false} />
              <output className="block text-center text-sm text-muted-foreground">{ts.startingDescription}</output>
            </div>
          )}
          {view === 'slow' && (
            <>
              <InfoBanner variant="warning">{ts.startingSlow}</InfoBanner>
              <Button type="button" className="w-full" onClick={onCheckAgain}>
                {ts.checkAgain}
              </Button>
            </>
          )}
          {view === 'failed' && (
            <>
              <InfoBanner variant="danger">{ts.failedDescription}</InfoBanner>
              <Button type="button" className="w-full" onClick={onTryAgain}>
                {ts.tryAgain}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

function headingFor(
  view: Exclude<TrialGateView, 'none'>,
  ts: ReturnType<typeof useI18n>['t']['settings']['billing']['trialGate'],
  trialDays: number,
  format: ReturnType<typeof useI18n>['format'],
): string {
  if (view === 'starting' || view === 'slow') return ts.startingTitle;
  if (view === 'failed') return ts.failedTitle;
  return format(ts.title, { days: trialDays });
}

function GateDescription({
  view,
  subscription,
}: Readonly<{ view: Exclude<TrialGateView, 'none'>; subscription: BillingSubscriptionResponse }>) {
  const { t, format } = useI18n();
  const { organization } = useOrganization();
  const ts = t.settings.billing.trialGate;
  if (view !== 'choose' && view !== 'ask-owner') return null;
  // Never the plan name: a workspace without a plan reads "Free" there.
  const workspace = organization?.name ?? '';
  return <CardDescription>{format(ts.description, { workspace, days: subscription.trialDays ?? DEFAULT_TRIAL_DAYS })}</CardDescription>;
}

/** The quiet line saying when the workspace is deleted if no trial is started. */
function DeletionNote({ subscription }: Readonly<{ subscription: BillingSubscriptionResponse }>) {
  const { t, format } = useI18n();
  if (!subscription.scheduledDeletionAt) return null;
  const date = new Date(subscription.scheduledDeletionAt);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <p className="text-center text-xs text-muted-foreground">
      {format(t.settings.billing.trialGate.deletionNote, { date: formatDate(date) })}
    </p>
  );
}

function ChooseTrialForm({
  subscription,
  trialDays,
}: Readonly<{ subscription: BillingSubscriptionResponse; trialDays: number }>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  const { data: plansData, isLoading: plansLoading, isError: plansError } = useBillingPlans(true);
  const startTrial = useStartTrial();
  const { data: settingsData } = useWorkspaceSettings();
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
    [settingsData],
  );
  const detailsGate = useBillingDetailsGate(t.settings.billing.mollie.billingDetailsRequired);

  const options = useMemo(() => trialPlanOptions(plansData?.plans), [plansData]);
  const [planId, setPlanId] = useState<string | null>(null);
  const [cycle, setCycle] = useState<TrialCycle>('monthly');
  // Until the person edits the seats they follow the plan: the members so far, within its maximum.
  const [seatsEdit, setSeatsEdit] = useState<{ value: number | undefined } | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const plan = options.find((option) => option.id === planId) ?? defaultTrialPlan(options);
  const maxSeats = plan?.maxMembers || undefined;
  const seats = seatsEdit ? seatsEdit.value : defaultTrialSeats(subscription.usedSeats, plan);
  const seatsValid = typeof seats === 'number' && seats >= 1 && (!maxSeats || seats <= maxSeats);
  const saving = annualSavingSummary(options);

  const handlePlanChange = (id: string) => {
    setPlanId(id);
    const next = options.find((option) => option.id === id) ?? null;
    // The new plan's maximum caps the seats.
    setSeatsEdit((current) =>
      current && next?.maxMembers && current.value && current.value > next.maxMembers ? { value: next.maxMembers } : current,
    );
  };

  const submit = async () => {
    if (!plan || !seatsValid || seats === undefined) return;
    setUnavailable(false);
    try {
      const result = await startTrial.mutateAsync({ planId: plan.id, seats, cycle });
      if (result?.url) {
        window.location.href = result.url;
        return;
      }
      toast.error(ts.startFailed);
    } catch (err) {
      if (detailsGate.intercept(err, () => void submit())) return;
      if (apiErrorCode(err) === 'TRIAL_UNAVAILABLE') {
        setUnavailable(true);
        return;
      }
      toast.error(err instanceof Error && err.message ? err.message : ts.startFailed);
    }
  };

  if (plansLoading) return <PageLoader fullScreen={false} />;
  if (plansError || options.length === 0 || !plan) {
    return <InfoBanner variant="warning">{ts.noPlans}</InfoBanner>;
  }

  const currency = planCurrency(plan);
  const chargeDate = trialChargeDate(new Date(), trialDays);
  const charge = trialFirstCharge(plan, seats ?? 0, cycle);
  const redirecting = startTrial.isPending || startTrial.isSuccess;

  return (
    <>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{ts.choosePlan}</legend>
          <RadioGroup value={plan.id} onValueChange={handlePlanChange} className="grid gap-2">
            {options.map((option) => {
              const checked = option.id === plan.id;
              return (
                <Label
                  key={option.id}
                  htmlFor={`trial-plan-${option.id}`}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal transition-colors',
                    'has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50',
                    checked ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                  )}
                >
                  <RadioGroupItem id={`trial-plan-${option.id}`} value={option.id} className="mt-1" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{option.name}</span>
                    {option.description && <span className="block text-xs text-muted-foreground">{option.description}</span>}
                  </span>
                  <span className="shrink-0 text-right text-sm">
                    {format(cycle === 'yearly' ? ts.perSeatYear : ts.perSeatMonth, {
                      price: formatPlanPrice(trialSeatPrice(option, cycle), planCurrency(option)),
                    })}
                  </span>
                </Label>
              );
            })}
          </RadioGroup>
        </fieldset>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <span className="block text-sm font-medium">{ts.billingCycle}</span>
            <SegmentedControl<TrialCycle>
              ariaLabel={ts.billingCycle}
              value={cycle}
              onChange={setCycle}
              options={[
                { value: 'monthly', label: ts.monthly },
                {
                  value: 'yearly',
                  label: saving.percent > 0 ? format(ts.yearlySave, { percent: saving.percent }) : ts.yearly,
                },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="trial-seats">{ts.seats}</Label>
            <NumberInput
              id="trial-seats"
              name="seats"
              min={1}
              max={maxSeats}
              value={seats}
              onValueChange={(value) => setSeatsEdit({ value })}
              aria-invalid={!seatsValid}
              className="w-24"
            />
          </div>
        </div>

        <div className="rounded-lg bg-muted/50 p-3 text-sm">
          <p>
            {format(ts.noChargeToday, { amount: formatPlanPrice(charge, currency), date: formatDate(chargeDate) })}{' '}
            <span className="text-muted-foreground">{t.settings.billing.mollie.excludingVat}</span>
          </p>
        </div>

        {unavailable && <InfoBanner variant="warning">{ts.unavailable}</InfoBanner>}

        <Button type="submit" size="lg" className="w-full" disabled={!seatsValid || redirecting}>
          {redirecting ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              {ts.redirecting}
            </>
          ) : (
            format(ts.startTrial, { days: trialDays })
          )}
        </Button>

        <DeletionNote subscription={subscription} />
      </form>
      {/* Outside the trial form: the dialog's own form is portalled, but its
          submit still bubbles through React to an enclosing form, which would
          start the trial a second time while the details are being saved. */}
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
    </>
  );
}
