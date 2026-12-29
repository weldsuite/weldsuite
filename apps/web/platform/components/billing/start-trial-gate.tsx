/**
 * StartTrialGate: the full-screen "Start your 14-day free trial" screen.
 *
 * A new workspace has no plan. While `GET /billing/subscription` answers
 * `trialAvailable: true` the whole app is blocked behind this screen (wired in
 * `WorkspaceLockGate`, so `/auth`, `/onboarding`, `/invite` and the other
 * minimal routes still bypass it). An owner or admin picks Starter or
 * Business, a cycle and the seats, and adds a payment method through Mollie:
 * a card, which is charged nothing, or iDEAL or Bancontact, which pay EUR 0.02
 * that comes off the first charge (`POST /billing/trial`). The payment method
 * is charged for the plan when the trial ends.
 *
 * The choice is a split screen: on one side what the trial is, a timeline of
 * when what happens (today, the reminder email, the first payment) and how it
 * is paid, with the price following the plan, seats and cycle as they are
 * picked; on the other one form with the plan, cycle and seats, the billing
 * details and what is due today. Starting the trial saves the billing details
 * first when they changed, so a new workspace needs no second step. Narrow
 * screens stack the two sides.
 *
 * A private person can start on Free instead, under the trial's button: no
 * payment method and no billing details (`POST /billing/free`).
 *
 * The same component shows the other screens of that flow: waiting for the
 * webhook after Mollie sends the browser back, and a retry when the payment
 * step failed. What it shows is decided in `trial-gate.ts`.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CalendarClock, Check, Loader2, Lock } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { ActivityTimeline, type ActivityTimelineItem } from '@weldsuite/ui/components/activity-timeline';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Form } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '@weldsuite/ui/components/popover';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { cn } from '@weldsuite/ui/lib/utils';
import { useOrganization, useUser } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { formatDate, formatDayMonth } from '@/lib/utils';
import { apiErrorCode, apiErrorDetails } from '@/lib/partner/api-errors';
import { isBillingDetailsRequired } from '@/hooks/use-billing-details-gate';
import { checkVatNumber } from '@weldsuite/app-api-client/schemas/vat-number';
import { useBillingPlans, useBillingVat, useStartFreePlan, useStartTrial } from '@/hooks/queries/use-billing-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useUpdateWorkspaceSettings, useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { annualSavingSummary } from '@/components/settings/plan-features';
import {
  formatPlanAmount,
  formatPlanPrice,
  markInclVat,
  planCharge,
  planPeopleText,
  planVatLabel,
  vatHint,
} from '@/components/settings/plan-pricing';
import { BillingDetailsFields, getBillingDetailsSchema } from '@/app/settings/billing/billing-details-fields';
import {
  billingDetailsFromSettings,
  toBillingDetailsPayload,
  type BillingDetails,
  type WorkspaceBillingSettings,
} from '@/app/settings/billing/billing-details';
import type { BillingSubscriptionResponse, BillingVatPreview, BillingVatQuestion } from '@/lib/api/domains/billing';
import type { Billing } from '@/lib/api/types/apps/billing.types';
import { FreePhoneDialog } from './free-phone-dialog';
import { ConsumerOrderTerms, useOrderButtonText } from './consumer-order';
import {
  DEFAULT_TRIAL_DAYS,
  canStartFree,
  defaultTrialPlan,
  defaultTrialSeats,
  trialChargeDate,
  trialDueToday,
  trialFirstCharge,
  trialPlanOptions,
  trialPlanWithRoom,
  trialReminderDate,
  trialSeatPrice,
  type TrialCycle,
  type TrialGateView,
  type TrialMethod,
} from './trial-gate';

const planCurrency = (plan: Billing.BillingPlan) => plan.currency || 'USD';

/**
 * The VAT of the billing details as they are typed, asked once the typing
 * stops. A VAT number goes along only once it has its country's format, so
 * VIES is never asked about half a number.
 */
function useTypedVat(country: string, vatNumber: string): { vat: BillingVatPreview | null; loading: boolean } {
  const numberCheck = country ? checkVatNumber(vatNumber, country) : null;
  const askedNumber = numberCheck?.valid ? numberCheck.compact : '';
  const typedQuestion = useMemo<BillingVatQuestion | null>(
    () => (country ? { country, vatNumber: askedNumber } : null),
    [country, askedNumber],
  );
  const question = useDebounce(typedQuestion, VAT_QUESTION_DELAY_MS);
  const vatQuery = useBillingVat(question !== null, question);
  // While a new question waits for the typing to stop, the last answer is out of date too.
  const settled = typedQuestion === question;
  const current = settled && question !== null && !vatQuery.isPlaceholderData && answers(vatQuery.data, question);
  const vat = current ? (vatQuery.data ?? null) : null;
  return { vat, loading: typedQuestion !== null && vat === null && (!settled || vatQuery.isFetching) };
}

/**
 * The first payment, formatted: with VAT once it is known or when the price
 * includes it, else "{amount} + VAT"; `null` while the plans load.
 */
function firstPaymentText(
  plan: Billing.BillingPlan | null,
  charge: number | null,
  rateBps: number | undefined,
  plusVat: (amount: string) => string,
): string | null {
  if (!plan || charge === null) return null;
  const currency = planCurrency(plan);
  const { tax, total } = planCharge(plan, charge, rateBps);
  const amount = formatPlanPrice(total, currency);
  return tax === null && !plan.priceIncludesVat ? plusVat(amount) : amount;
}

/** A plan's price in words: "€29 per seat / month", or "€10 / month incl. VAT" for one price with VAT in it. */
function planPriceText(
  plan: Billing.BillingPlan,
  cycle: TrialCycle,
  { t, format }: Pick<ReturnType<typeof useI18n>, 't' | 'format'>,
): string {
  const { trialGate, planPrice } = t.settings.billing;
  const [perMonth, perYear] = plan.flatPrice
    ? [planPrice.flatPerMonth, planPrice.flatPerYear]
    : [trialGate.perSeatMonth, trialGate.perSeatYear];
  const price = formatPlanPrice(trialSeatPrice(plan, cycle), planCurrency(plan));
  return markInclVat(plan, format(cycle === 'yearly' ? perYear : perMonth, { price }), planPrice);
}

/** How long the billing details rest before their VAT is asked for. */
const VAT_QUESTION_DELAY_MS = 400;

const compactVatNumber = (value: string | null | undefined) => (value ?? '').replace(/[\s.-]/g, '').toUpperCase();

/**
 * Whether `answer` is about `question`: a server that doesn't know the
 * question answers for the saved details, whose VAT would be wrong here. A
 * number the server can't read (one without its country prefix) comes back
 * as no number, marked invalid, as a checkout would treat it.
 */
function answers(answer: BillingVatPreview | undefined, question: BillingVatQuestion): answer is BillingVatPreview {
  if (answer?.country !== question.country) return false;
  if (!question.vatNumber) return !answer.vatNumber;
  if (!answer.vatNumber) return answer.vatNumberStatus === 'invalid';
  return compactVatNumber(answer.vatNumber) === compactVatNumber(question.vatNumber);
}

type TrialGateCopy = ReturnType<typeof useI18n>['t']['settings']['billing']['trialGate'];

/** `<time dateTime>` wants the day, not the moment. */
const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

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

  if (view === 'choose') {
    return <ChooseTrialScreen subscription={subscription} trialDays={trialDays} headingRef={headingRef} />;
  }

  return (
    <GateMain>
      <Card className="my-auto w-full max-w-xl">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <CalendarClock className="h-6 w-6 text-primary" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">
            <h1 id="start-trial-heading" ref={headingRef} tabIndex={-1} className="outline-none">
              {headingFor(view, ts, trialDays, format)}
            </h1>
          </CardTitle>
          {view === 'ask-owner' && <GateDescription trialDays={trialDays} />}
        </CardHeader>
        <CardContent className="space-y-4">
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
    </GateMain>
  );
}

/**
 * The gate replaces the whole shell, so this is the page, not a dialog over
 * it. It stays below the dialog layer (z-50): the step-up and usage dialogs
 * have to show over it. Its child centres itself with `my-auto`: unlike
 * `align-items: center`, an auto margin never pushes the top of a screen
 * taller than the window out of reach.
 */
function GateMain({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <main
      aria-labelledby="start-trial-heading"
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-muted/40 p-4"
    >
      {children}
    </main>
  );
}

function headingFor(
  view: Exclude<TrialGateView, 'none'>,
  ts: TrialGateCopy,
  trialDays: number,
  format: ReturnType<typeof useI18n>['format'],
): string {
  if (view === 'starting' || view === 'slow') return ts.startingTitle;
  if (view === 'failed') return ts.failedTitle;
  return format(ts.title, { days: trialDays });
}

function GateDescription({ trialDays }: Readonly<{ trialDays: number }>) {
  const { t, format } = useI18n();
  const { organization } = useOrganization();
  // Never the plan name: a workspace without a plan reads "Free" there.
  const workspace = organization?.name ?? '';
  return (
    <CardDescription>{format(t.settings.billing.trialGate.description, { workspace, days: trialDays })}</CardDescription>
  );
}

/** The quiet line saying when the workspace is deleted if no trial is started. */
function DeletionNote({
  subscription,
  freeOffered = false,
}: Readonly<{ subscription: BillingSubscriptionResponse; freeOffered?: boolean }>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  if (!subscription.scheduledDeletionAt) return null;
  const date = new Date(subscription.scheduledDeletionAt);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <p className="text-center text-xs text-muted-foreground">
      {format(freeOffered ? ts.deletionNoteFree : ts.deletionNote, { date: formatDate(date) })}
    </p>
  );
}

/** Under the trial's button: starting on Free instead, which asks for nothing else on this screen. */
function StartFree({
  disabled,
  starting,
  error,
  onStart,
}: Readonly<{ disabled: boolean; starting: boolean; error: string | null; onStart: () => void }>) {
  const { t } = useI18n();
  const ts = t.settings.billing.trialGate;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        {ts.freeOr}
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>
      {error && <InfoBanner variant="warning">{error}</InfoBanner>}
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        disabled={disabled}
        aria-describedby="start-free-hint"
        onClick={onStart}
      >
        {starting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
        {starting ? ts.startingFree : ts.startFree}
      </Button>
      <p id="start-free-hint" className="text-center text-xs text-muted-foreground text-pretty">
        {ts.startFreeHint}
      </p>
    </div>
  );
}

/**
 * Starts the free plan of private people, from its button below the trial.
 * Somebody who has to prove a mobile number first gets `phone`, a dialog that
 * asks for it.
 */
function useStartFree(countries: readonly string[] | undefined) {
  const { t } = useI18n();
  const failed = t.settings.billing.trialGate.startFreeFailed;
  const startFree = useStartFreePlan();
  const [error, setError] = useState<string | null>(null);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const start = async () => {
    setError(null);
    if (countries) {
      setPhoneOpen(true);
      return;
    }
    try {
      await startFree.mutateAsync(undefined);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : failed);
    }
  };
  // Stays true once it worked, until the subscription read again takes this screen away.
  const starting = startFree.isPending || startFree.isSuccess;
  const phone = countries ? (
    <FreePhoneDialog
      open={phoneOpen}
      onOpenChange={setPhoneOpen}
      countries={countries}
      starting={starting}
      onConfirm={(code) => startFree.mutateAsync(code)}
    />
  ) : null;
  return { start, starting, error, phone };
}

/** Whom the invoice is for, until someone fills it in: a private person themselves, else the workspace. */
function useBilledTo(isPersonal: boolean): { name: string; email: string } {
  const workspaceName = useOrganization().organization?.name ?? '';
  const { user } = useUser();
  const ownName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  return {
    name: (isPersonal && ownName) || workspaceName,
    email: user?.primaryEmailAddress?.emailAddress ?? '',
  };
}

/** The billing details form, filled from what is saved or known already. */
function useDetailsForm(isPersonal: boolean) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  const { name: billedName, email: userEmail } = useBilledTo(isPersonal);
  const { data: settingsData } = useWorkspaceSettings();
  // Keyed on the values, not the settings object: an equal copy must not reset the form below.
  const savedKey = JSON.stringify(
    billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
  );
  const savedDetails = useMemo(() => JSON.parse(savedKey) as BillingDetails, [savedKey]);
  // What is saved, with the gaps a new workspace always has filled from what is known already.
  const startingDetails = useMemo<BillingDetails>(
    () => ({
      ...savedDetails,
      email: savedDetails.email || userEmail,
      company: savedDetails.company || billedName,
    }),
    [savedDetails, userEmail, billedName],
  );
  const detailsForm = useForm<BillingDetails>({
    resolver: zodResolver(getBillingDetailsSchema({ t, format }, isPersonal)),
    defaultValues: startingDetails,
  });
  // The settings arrive after the first render: take them until the person types.
  useEffect(() => {
    if (!detailsForm.formState.isDirty) detailsForm.reset(startingDetails);
  }, [startingDetails, detailsForm]);

  /** The server still missed billing details: mark those fields. */
  const markMissingDetails = (err: unknown) => {
    const missing = apiErrorDetails<{ missing?: string[] }>(err)?.missing ?? [];
    const v = t.settings.generalSettings.validation;
    const fields: Partial<Record<string, [keyof BillingDetails, string]>> = {
      legalName: ['company', isPersonal ? ts.nameRequired : v.companyNameRequired],
      addressLine1: ['addressLine1', v.addressRequired],
      postalCode: ['postalCode', v.postalCodeRequired],
      city: ['city', v.cityRequired],
      country: ['country', v.countryRequired],
    };
    let first = true;
    for (const key of missing) {
      const field = fields[key];
      if (!field) continue;
      detailsForm.setError(field[0], { message: field[1] }, { shouldFocus: first });
      first = false;
    }
    toast.error(t.settings.billing.mollie.billingDetailsRequired);
  };
  return { detailsForm, savedDetails, markMissingDetails };
}

/** The seats the trial is for. Until the person edits them they follow the plan. */
function seatsToBill(
  plan: ReturnType<typeof defaultTrialPlan>,
  edit: { value: number | undefined } | null,
  usedSeats: number,
) {
  const maxSeats = plan?.maxMembers || undefined;
  const flat = plan?.flatPrice === true;
  // A flat price has no seats to choose: one is billed, whoever is in the workspace.
  const chosenSeats = edit ? edit.value : defaultTrialSeats(usedSeats, plan);
  const seats = flat ? 1 : chosenSeats;
  const seatsValid = typeof seats === 'number' && seats >= 1 && (!maxSeats || seats <= maxSeats);
  return { flat, maxSeats, seats, seatsValid };
}

function ChooseTrialScreen({
  subscription,
  trialDays,
  headingRef,
}: Readonly<{
  subscription: BillingSubscriptionResponse;
  trialDays: number;
  headingRef: RefObject<HTMLHeadingElement | null>;
}>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  const { data: plansData, isLoading: plansLoading, isError: plansError } = useBillingPlans(true);
  const startTrial = useStartTrial();
  const free = useStartFree(plansData?.freePhone?.countries);
  const saveDetails = useUpdateWorkspaceSettings();
  const isPersonal = subscription.audience === 'personal';
  const { detailsForm, savedDetails, markMissingDetails } = useDetailsForm(isPersonal);
  const [country, vatNumber] = detailsForm.watch(['country', 'vatNumber']);
  const { vat, loading: vatLoading } = useTypedVat(country, vatNumber);

  const options = useMemo(() => trialPlanOptions(plansData?.plans), [plansData]);
  const freeOffered = canStartFree(subscription, plansData?.plans);
  const [planId, setPlanId] = useState<string | null>(null);
  const [cycle, setCycle] = useState<TrialCycle>('monthly');
  const [method, setMethod] = useState<TrialMethod>('card');
  // Until the person edits the seats they follow the plan: the members so far, within its maximum.
  const [seatsEdit, setSeatsEdit] = useState<{ value: number | undefined } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  // Open while someone asks for more seats than the plan has.
  const [seatLimitOpen, setSeatLimitOpen] = useState(false);

  const plan = options.find((option) => option.id === planId) ?? defaultTrialPlan(options);
  const { flat, maxSeats, seats, seatsValid } = seatsToBill(plan, seatsEdit, subscription.usedSeats);
  const saving = annualSavingSummary(options);
  // A private person's order: the first payment waits until their right of withdrawal has ended.
  const order = subscription.consumer?.order ?? null;
  const orderButtonText = useOrderButtonText();
  const chargeDate = order ? new Date(order.trialEndsAt) : trialChargeDate(new Date(), trialDays);
  const charge = plan ? trialFirstCharge(plan, seats ?? 0, cycle) : null;
  // What the first payment is, said the same in both columns: with VAT once it is known.
  const chargeAmount = firstPaymentText(plan, charge, vat?.vat?.rateBps, (amount) => format(ts.amountPlusVat, { amount }));

  // The seats asked for past the plan's maximum, and the plan with room for them.
  const wantedSeats = maxSeats && seats !== undefined && seats > maxSeats ? seats : (maxSeats ?? 0) + 1;
  const roomierPlan = maxSeats ? trialPlanWithRoom(options, plan, wantedSeats) : null;

  const handleSeatsChange = (value: number | undefined) => {
    setSeatsEdit({ value });
    setSeatLimitOpen(maxSeats !== undefined && value !== undefined && value > maxSeats);
  };

  const switchToRoomierPlan = () => {
    if (!roomierPlan) return;
    setPlanId(roomierPlan.id);
    setSeatsEdit({ value: wantedSeats });
    setSeatLimitOpen(false);
  };

  const handlePlanChange = (id: string) => {
    setPlanId(id);
    setSeatLimitOpen(false);
    const next = options.find((option) => option.id === id) ?? null;
    // The new plan's maximum caps the seats.
    setSeatsEdit((current) =>
      current && next?.maxMembers && current.value && current.value > next.maxMembers ? { value: next.maxMembers } : current,
    );
  };

  const submit = detailsForm.handleSubmit(async (details) => {
    if (!plan || !seatsValid || seats === undefined) return;
    setUnavailable(false);
    // Saved first, only when changed: the trial's checkout reads them from the workspace.
    const payload = toBillingDetailsPayload(details);
    if (JSON.stringify(payload) !== JSON.stringify(toBillingDetailsPayload(savedDetails))) {
      try {
        await saveDetails.mutateAsync(payload);
        detailsForm.reset(details);
      } catch {
        toast.error(t.settings.billing.messages.updateFailed);
        return;
      }
    }
    try {
      const result = await startTrial.mutateAsync({ planId: plan.id, seats, cycle, method });
      if (result?.url) {
        window.location.href = result.url;
        return;
      }
      toast.error(ts.startFailed);
    } catch (err) {
      if (isBillingDetailsRequired(err)) {
        markMissingDetails(err);
        return;
      }
      if (apiErrorCode(err) === 'TRIAL_UNAVAILABLE') {
        setUnavailable(true);
        return;
      }
      toast.error(err instanceof Error && err.message ? err.message : ts.startFailed);
    }
  });

  const redirecting = saveDetails.isPending || startTrial.isPending || startTrial.isSuccess;

  return (
    <GateMain>
      <div className="@container my-auto w-full max-w-4xl overflow-clip rounded-2xl border bg-card text-card-foreground shadow-sm">
        <div className="grid @3xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <TrialPanel
            headingRef={headingRef}
            trialDays={trialDays}
            chargeDate={chargeDate}
            cycle={cycle}
            chargeAmount={chargeAmount}
            freeUntilCharge={order !== null}
          />

          <div className="p-6 @3xl:p-8">
            {plansLoading && <PageLoader fullScreen={false} />}
            {!plansLoading && (plansError || options.length === 0 || !plan) && (
              <InfoBanner variant="warning">{ts.noPlans}</InfoBanner>
            )}
            {!plansLoading && plan && (
              <Form {...detailsForm}>
                <form className="space-y-6" noValidate onSubmit={(event) => void submit(event)}>
                  <fieldset className="space-y-2">
                    <legend className="mb-3 text-base font-semibold">{ts.choosePlan}</legend>
                    <RadioGroup
                      value={plan.id}
                      onValueChange={handlePlanChange}
                      className="grid gap-2 @md:grid-cols-2"
                    >
                      {options.map((option) => (
                        <PlanOption key={option.id} option={option} cycle={cycle} checked={option.id === plan.id} />
                      ))}
                    </RadioGroup>
                  </fieldset>

                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="space-y-1.5">
                      <span className="block text-sm font-medium">{ts.billingCycle}</span>
                      <SegmentedControl<TrialCycle>
                        ariaLabel={ts.billingCycle}
                        // As tall as the seats stepper beside it.
                        size="default"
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
                    {flat ? (
                      <p className="pb-2 text-sm text-muted-foreground">
                        {planPeopleText(plan, t.settings.billing.planPrice)}
                      </p>
                    ) : (
                      <SeatLimitPopover
                        open={seatLimitOpen}
                        onOpenChange={setSeatLimitOpen}
                        plan={plan}
                        maxSeats={maxSeats}
                        roomierPlan={roomierPlan}
                        cycle={cycle}
                        onSwitch={switchToRoomierPlan}
                      >
                        <div className="space-y-1.5">
                          <Label htmlFor="trial-seats">{ts.seats}</Label>
                          <NumberInput
                            id="trial-seats"
                            name="seats"
                            stepper
                            min={1}
                            max={maxSeats}
                            value={seats}
                            onValueChange={handleSeatsChange}
                            onLimit={(limit) => setSeatLimitOpen(limit === 'max')}
                            aria-invalid={!seatsValid}
                          />
                        </div>
                      </SeatLimitPopover>
                    )}
                  </div>

                  <fieldset>
                    <legend className="mb-3 text-base font-semibold">{t.settings.billing.billingDetails}</legend>
                    <BillingDetailsFields
                      form={detailsForm}
                      optionalLabel={ts.optional}
                      personal={isPersonal}
                      labels={{
                        email: ts.fieldEmail,
                        addressLine1: ts.fieldAddress,
                        addressLine2: ts.fieldAddressLine2,
                        postalCode: ts.fieldPostalCode,
                      }}
                    />
                  </fieldset>

                  <MethodChoice method={method} currency={planCurrency(plan)} onChange={setMethod} />

                  <TrialSummary
                    plan={plan}
                    dueToday={trialDueToday(method)}
                    seats={seats ?? 0}
                    cycle={cycle}
                    charge={charge ?? 0}
                    trialDays={trialDays}
                    freeUntil={order ? chargeDate : null}
                    vat={vat}
                    vatLoading={vatLoading}
                  />

                  {unavailable && <InfoBanner variant="warning">{ts.unavailable}</InfoBanner>}

                  <div className="space-y-3">
                    {order && chargeAmount && (
                      <ConsumerOrderTerms order={order} cycle={cycle} amount={chargeAmount} firstPayment="after-trial" />
                    )}
                    {/* A private person's button says that ordering means paying; long, so it may wrap. */}
                    <Button type="submit" size="lg" className="h-auto min-h-10 w-full whitespace-normal" disabled={!seatsValid || redirecting || free.starting}>
                      {redirecting ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                          {ts.redirecting}
                        </>
                      ) : (
                        <>
                          {order && chargeAmount
                            ? orderButtonText(order, cycle, chargeAmount, 'after-trial')
                            : format(ts.startTrial, { days: trialDays })}
                        </>
                      )}
                    </Button>
                    {freeOffered && (
                      <StartFree
                        disabled={redirecting || free.starting}
                        starting={free.starting}
                        error={free.error}
                        onStart={() => void free.start()}
                      />
                    )}
                    <DeletionNote subscription={subscription} freeOffered={freeOffered} />
                  </div>
                </form>
              </Form>
            )}
          </div>
        </div>
      </div>
      {/* Outside the trial's form: it has a form of its own. */}
      {free.phone}
    </GateMain>
  );
}

/** A card or iDEAL/Bancontact: asked here, as what is paid today differs and is fixed before Mollie opens. */
function MethodChoice({
  method,
  currency,
  onChange,
}: Readonly<{ method: TrialMethod; currency: string; onChange: (method: TrialMethod) => void }>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  const options: { value: TrialMethod; label: string; hint: string }[] = [
    { value: 'card', label: ts.methodCard, hint: ts.methodCardHint },
    {
      value: 'bank',
      label: ts.methodBank,
      hint: format(ts.methodBankHint, { amount: formatPlanAmount(trialDueToday('bank'), currency) }),
    },
  ];
  return (
    <fieldset>
      <legend className="mb-3 text-base font-semibold">{ts.paymentMethod}</legend>
      <RadioGroup
        value={method}
        onValueChange={(value) => onChange(value === 'bank' ? 'bank' : 'card')}
        className="grid gap-2 @md:grid-cols-2"
      >
        {options.map(({ value, label, hint }) => (
          <OptionTile key={value} id={`trial-method-${value}`} checked={value === method}>
            <span className="text-sm leading-5 font-medium">{label}</span>
            <RadioGroupItem id={`trial-method-${value}`} value={value} className="row-span-2 self-start" />
            <span className="text-xs leading-4 text-muted-foreground text-pretty">{hint}</span>
          </OptionTile>
        ))}
      </RadioGroup>
    </fieldset>
  );
}

function PlanOption({
  option,
  cycle,
  checked,
}: Readonly<{ option: Billing.BillingPlan; cycle: TrialCycle; checked: boolean }>) {
  const { t, format } = useI18n();
  const id = `trial-plan-${option.id}`;
  return (
    <OptionTile id={id} checked={checked}>
      <span className="text-sm leading-5 font-medium">{option.name}</span>
      <RadioGroupItem id={id} value={option.id} className="row-span-2" />
      <span className="text-[13px] leading-5 text-muted-foreground tabular-nums">
        {planPriceText(option, cycle, { t, format })}
      </span>
      {option.description && (
        <span className="mt-0.5 text-xs leading-4 text-muted-foreground text-pretty">{option.description}</span>
      )}
    </OptionTile>
  );
}

/** The tile of a radio: its name over a line about it, the radio on the right of both. */
function OptionTile({ id, checked, children }: Readonly<{ id: string; checked: boolean; children: ReactNode }>) {
  return (
    <Label
      htmlFor={id}
      className={cn(
        'grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] content-start items-center gap-x-3 gap-y-0 rounded-lg border px-4 py-2.5 font-normal transition-colors',
        'has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50',
        checked ? 'border-foreground bg-muted/40' : 'hover:bg-muted/50',
      )}
    >
      {children}
    </Label>
  );
}

/**
 * Above the seats, while someone asks for more than the plan has: the plan's
 * maximum and, when another plan has room, a button that switches to it with
 * the seats asked for. Focus stays on the stepper and a status line reads the
 * message out; the popover comes next in the tab order, so Tab reaches the
 * button. When it closes from inside, focus returns to the seats.
 */
function SeatLimitPopover({
  open,
  onOpenChange,
  plan,
  maxSeats,
  roomierPlan,
  cycle,
  onSwitch,
  children,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: Billing.BillingPlan | null;
  maxSeats: number | undefined;
  roomierPlan: Billing.BillingPlan | null;
  cycle: TrialCycle;
  onSwitch: () => void;
  children: ReactNode;
}>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  const anchorRef = useRef<HTMLDivElement>(null);
  const focusInside = useRef(false);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const shown = open && plan !== null && maxSeats !== undefined;
  const focusSeats = () => anchorRef.current?.querySelector<HTMLInputElement>('input')?.focus();

  const title = shown ? format(ts.seatLimitTitle, { plan: plan.name, count: maxSeats }) : '';
  let body = shown ? ts.seatLimitNoRoom : '';
  if (shown && roomierPlan) {
    body = format(roomierPlan.maxMembers ? ts.seatLimitRoomUpTo : ts.seatLimitRoomUnlimited, {
      plan: roomierPlan.name,
      count: roomierPlan.maxMembers ?? 0,
      price: planPriceText(roomierPlan, cycle, { t, format }),
    });
  }

  return (
    <Popover open={shown} onOpenChange={onOpenChange}>
      <div>
        <PopoverAnchor asChild>
          <div ref={anchorRef}>{children}</div>
        </PopoverAnchor>
        {/* The popover renders here, right after the stepper in the tab order. */}
        <div ref={setSlot} />
        <output className="sr-only">{shown ? `${title} ${body}` : ''}</output>
      </div>
      <PopoverContent
        container={slot}
        side="top"
        align="end"
        sideOffset={6}
        collisionPadding={16}
        aria-label={title}
        className="w-72 p-3"
        // A hint, not a dialog: the stepper keeps focus, and pressing it again doesn't count as outside.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusInside.current = false;
        }}
        onFocus={() => {
          focusInside.current = true;
        }}
        onInteractOutside={(event) => {
          if (event.target instanceof Node && anchorRef.current?.contains(event.target)) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (focusInside.current && (!document.activeElement || document.activeElement === document.body)) focusSeats();
        }}
      >
        <p className="text-sm leading-5 font-medium text-balance">{title}</p>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground text-pretty">{body}</p>
        {roomierPlan && (
          <Button type="button" size="sm" className="mt-3 w-full" onClick={onSwitch}>
            {format(ts.seatLimitSwitch, { plan: roomierPlan.name })}
          </Button>
        )}
        <PopoverArrow />
      </PopoverContent>
    </Popover>
  );
}

/** What the receipt's price is for: "3 seats × €29.00", or the people a flat price covers. */
function receiptQuantityText(
  plan: Billing.BillingPlan,
  seats: number,
  price: string,
  { t, format }: Pick<ReturnType<typeof useI18n>, 't' | 'format'>,
): string {
  const { trialGate, planPrice } = t.settings.billing;
  if (plan.flatPrice) return planPeopleText(plan, planPrice);
  return format(seats === 1 ? trialGate.receiptSeatsOne : trialGate.receiptSeats, { seats, price });
}

/**
 * The receipt: what is paid every cycle once the trial ends (the seats, the
 * VAT the billing details lead to and the total), then what is due today.
 * When that starts is the timeline's to say. Amounts keep their cents so the
 * column lines up. Until the VAT is known the total is without it.
 */
function TrialSummary({
  plan,
  seats,
  cycle,
  charge,
  dueToday,
  trialDays,
  freeUntil,
  vat,
  vatLoading,
}: Readonly<{
  plan: Billing.BillingPlan;
  seats: number;
  cycle: TrialCycle;
  /** In cents: before VAT, unless the plan's price includes it. */
  charge: number;
  /** In cents: what the chosen payment method pays to start the trial. */
  dueToday: number;
  trialDays: number;
  /** The day of the first payment, when the trial is longer than its days (a private person's). */
  freeUntil: Date | null;
  /** `GET /billing/vat` for the details in the form; null when it failed, has not answered or is out of date. */
  vat: BillingVatPreview | null;
  vatLoading: boolean;
}>) {
  const { t, format, language } = useI18n();
  const ts = t.settings.billing.trialGate;
  const m = t.settings.billing.mollie;
  const currency = planCurrency(plan);
  const money = (cents: number) => formatPlanAmount(cents, currency);
  const rate = vat?.vat?.rateBps;
  const { tax, total } = planCharge(plan, charge, rate);
  // Home-country VAT needs no explaining; reverse charge, another country's VAT or none does.
  const ownCountrysVat = vat?.vat?.treatment === 'domestic' && !vat.vat.rateCountry;
  const hint = vat && !ownCountrysVat ? vatHint(vat, language, m, format) : null;
  const yearly = cycle === 'yearly';

  let vatValue: string;
  if (tax !== null) vatValue = money(tax);
  else if (vatLoading) vatValue = m.vatChecking;
  // Not saved yet, or not complete: the billing details above decide it.
  else vatValue = ts.vatFromDetails;

  let totalLabel = yearly ? ts.totalPerYearExclVat : ts.totalPerMonthExclVat;
  if (tax !== null || plan.priceIncludesVat) totalLabel = yearly ? ts.totalPerYear : ts.totalPerMonth;

  return (
    // One bordered card: the bill on white, what is due today in a grey band that closes it.
    <div className="overflow-clip rounded-lg border bg-card text-sm">
      <div className="px-4 py-3">
        <dl>
          <div className="flex items-baseline justify-between gap-4 leading-5">
            <dt className="min-w-0">
              {plan.name}
              <span className="text-muted-foreground">
                {' · '}
                {receiptQuantityText(plan, seats, money(trialSeatPrice(plan, cycle)), { t, format })}
              </span>
            </dt>
            <dd className="shrink-0 tabular-nums">{money(charge)}</dd>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-4 leading-5 text-muted-foreground">
            <dt>{planVatLabel(plan, rate, language, t.settings.billing, format)}</dt>
            <dd className="shrink-0 text-right tabular-nums">{vatValue}</dd>
          </div>
        </dl>
        {hint ? <p className="mt-1 text-xs leading-4 text-muted-foreground text-pretty">{hint}</p> : null}
        <dl className="mt-2 flex items-baseline justify-between gap-4 border-t pt-2 leading-5 font-medium">
          <dt>{totalLabel}</dt>
          <dd className="tabular-nums">{money(total)}</dd>
        </dl>
      </div>
      <dl className="flex items-center justify-between gap-4 border-t bg-muted/50 px-4 py-2.5">
        <dt className="flex items-center gap-2 font-medium">
          {ts.dueToday}
          <Badge variant="outline" className="bg-card font-normal text-muted-foreground">
            {freeUntil
              ? format(t.settings.billing.consumer.freeUntil, { date: formatDayMonth(freeUntil) })
              : format(ts.trialBadge, { days: trialDays })}
          </Badge>
        </dt>
        <dd className="text-lg leading-6 font-semibold tabular-nums">{money(dueToday)}</dd>
      </dl>
    </div>
  );
}

/**
 * The left column: the trial in a few words, a timeline of when what happens,
 * and a quiet line on how it is paid. The line sits at the bottom of the
 * column, level with the button on the other side.
 */
function TrialPanel({
  headingRef,
  trialDays,
  chargeDate,
  cycle,
  chargeAmount,
  freeUntilCharge,
}: Readonly<{
  headingRef: RefObject<HTMLHeadingElement | null>;
  trialDays: number;
  chargeDate: Date;
  cycle: TrialCycle;
  /** The first payment, formatted; `null` while the plans load. */
  chargeAmount: string | null;
  /** The trial runs until the first payment, not a number of days (a private person's). */
  freeUntilCharge: boolean;
}>) {
  const { t, format } = useI18n();
  const { organization } = useOrganization();
  const ts = t.settings.billing.trialGate;
  const thenLine = cycle === 'yearly' ? ts.thenPerYear : ts.thenPerMonth;
  const then = chargeAmount ? format(thenLine, { amount: chargeAmount }) : null;

  return (
    <div className="flex flex-col border-b bg-muted/50 p-6 @3xl:border-r @3xl:border-b-0 @3xl:p-8">
      <hgroup>
        {organization?.name ? (
          <p className="text-xs leading-4 text-muted-foreground">{format(ts.eyebrow, { workspace: organization.name })}</p>
        ) : null}
        <h1
          id="start-trial-heading"
          ref={headingRef}
          tabIndex={-1}
          className="mt-2 text-[28px] leading-8 font-semibold tracking-tight text-balance outline-none first:mt-0"
        >
          {freeUntilCharge
            ? format(t.settings.billing.consumer.freeUntil, { date: formatDayMonth(chargeDate) })
            : format(ts.panelTitle, { days: trialDays })}
        </h1>
        {/* One sentence per line: the price, then until when it can be cancelled. */}
        <p className="mt-2 text-sm text-muted-foreground">
          {then ? <span className="block">{then}</span> : null}
          <span className="block">{format(ts.cancelBefore, { date: formatDayMonth(chargeDate) })}</span>
        </p>
      </hgroup>
      <TrialTimeline className="mt-8" trialDays={trialDays} chargeDate={chargeDate} chargeAmount={chargeAmount} />
      {/* At least the timeline's own gap above the payment line; more when the other column is taller. */}
      <div aria-hidden="true" className="min-h-8 flex-1" />
      <p className="flex gap-2 border-t pt-4 text-xs leading-4 text-muted-foreground text-pretty">
        <Lock className="size-3.5 shrink-0" aria-hidden="true" />
        {ts.paymentNote}
      </p>
    </div>
  );
}

/** Today, the reminder email and the first payment, as a timeline. */
function TrialTimeline({
  trialDays,
  chargeDate,
  chargeAmount,
  className,
}: Readonly<{ trialDays: number; chargeDate: Date; chargeAmount: string | null; className?: string }>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing.trialGate;
  const reminderDate = trialReminderDate(chargeDate, trialDays);
  const items: ActivityTimelineItem[] = [
    {
      id: 'today',
      title: ts.timelineToday,
      description: ts.timelineTodayDescription,
      time: ts.today,
      icon: Check,
      tone: 'primary',
    },
  ];
  if (reminderDate) {
    items.push({
      id: 'reminder',
      title: ts.timelineReminder,
      description: ts.timelineReminderDescription,
      time: formatDayMonth(reminderDate),
      dateTime: isoDay(reminderDate),
      upcoming: true,
    });
  }
  items.push({
    id: 'charge',
    title: chargeAmount ? format(ts.timelineCharge, { amount: chargeAmount }) : ts.timelineChargeNoAmount,
    description: ts.timelineChargeDescription,
    time: formatDayMonth(chargeDate),
    dateTime: isoDay(chargeDate),
    upcoming: true,
  });
  return <ActivityTimeline size="sm" label={ts.timelineLabel} items={items} className={className} />;
}
