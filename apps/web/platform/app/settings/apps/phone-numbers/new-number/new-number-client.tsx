import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { creditBalanceSchema } from '@weldsuite/app-api-client/schemas/credits';
import type {
  AvailableDid,
  BuyNumberInput,
  CoverageCity,
  InsufficientTokensDetails,
  NumberBilling,
  NumberGroup,
  NumberReservation,
  PhoneNumberType,
  RegistrationCheck,
  RegistrationProblem,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { CheckoutLayout } from '@weldsuite/ui/components/checkout-layout';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { cn } from '@weldsuite/ui/lib/utils';
import { usePermissions } from '@weldsuite/permissions/react';
import { getTranslations } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import {
  useAutoTopUp,
  useBuyCredits,
  useCreditsBalance,
  useUpdateAutoTopUp,
} from '@/hooks/queries/use-billing-queries';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import {
  isNumberTaken,
  isOrderingUnavailable,
  parseInsufficientTokens,
  parseRegistrationIncomplete,
  useBuyNumber,
  useNumberSearch,
  useRegistrationRequirement,
  useReserveNumber,
} from '@/hooks/queries/use-phone-number-registration-queries';
import { billingDetailsFromSettings, type WorkspaceBillingSettings } from '@/app/settings/billing/billing-details';
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import { BuyCreditsDialog } from '@/app/settings/billing/buy-credits-dialog';
import { useCreditCheckoutReturn } from '@/app/settings/billing/credit-checkout-return';
import {
  CREDITS_PAY,
  canOfferAutoTopUp,
  parseBillingProblem,
  type NumberBillingProblem,
} from '@/lib/telephony/number-billing';
import {
  buildSteps,
  needsCity,
  nextStep,
  numberTypesForCountry,
  previousStep,
  type PurchaseStep,
} from '@/lib/telephony/registration';
import { ChargedNow, ConfirmStep, PayButton, PurchaseSummary, type ConfirmValues } from './confirm-step';
import { defaultSearchCountry } from './countries';
import { NumberStep } from './number-step';
import { RegistrationStepBody, canLeaveStep, type RegistrationSelection } from './registration-flow';
import { clearDraft, loadDraft, saveDraft, type PurchaseDraft } from './purchase-draft';
import { useDocumentProgress } from './use-document-progress';

export { defaultSearchCountry } from './countries';

const EMPTY_SELECTION: RegistrationSelection = { identityId: null, identityType: null, addressId: null };

/** Back from a top-up's checkout (`?credits=` or `?checkout=`): the only time a saved purchase is picked up again. */
function returnedFromCheckout(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.has('credits') || params.has('checkout');
}

/** What the buy endpoint gets: the group, the held number if one was picked, the registration and the confirm step's values. */
function purchaseInput(args: {
  group: NumberGroup;
  country: string;
  picked: AvailableDid | null;
  reservationId: string | undefined;
  selection: RegistrationSelection;
  onetimeDocumentId: string | undefined;
  values: ConfirmValues;
}): BuyNumberInput {
  const { group, country, picked, reservationId, selection, onetimeDocumentId, values } = args;
  const serviceDescription = values.serviceDescription.trim();
  const displayName = values.displayName.trim();
  return {
    groupId: group.id,
    skuId: group.skuId,
    countryCode: country,
    numberType: group.numberType,
    ...(picked ? { availableNumberId: picked.id, number: picked.number } : {}),
    ...(reservationId ? { reservationId } : {}),
    ...(selection.identityId ? { identityId: selection.identityId } : {}),
    ...(selection.addressId ? { addressId: selection.addressId } : {}),
    ...(serviceDescription ? { serviceDescription } : {}),
    ...(onetimeDocumentId ? { onetimeDocumentId } : {}),
    ...(displayName ? { displayName } : {}),
  };
}

/** The toast after ordering: active at once, waiting for the carrier's verification, or still being ordered. */
function orderedMessage(status: string, t: { orderedActive: string; orderedPending: string; orderedOrdering: string }) {
  if (status === 'active') return t.orderedActive;
  if (status === 'pending') return t.orderedPending;
  return t.orderedOrdering;
}

interface SummaryFooterProps {
  group: NumberGroup | null;
  /** Who pays for the number: the plan's bill or bought credits. */
  billing: NumberBilling;
  isFirst: boolean;
  isLast: boolean;
  /** Continue was pressed before the step had what it needs. */
  blocked: boolean;
  canManage: boolean;
  isPaying: boolean;
  /** The confirm step's form, which the pay button sends. */
  formId: string;
  onContinue: () => void;
  onBack: () => void;
}

/** The bottom of the purchase summary: what is charged now, then the button that goes on or pays, and the way back. */
function SummaryFooter({
  group,
  billing,
  isFirst,
  isLast,
  blocked,
  canManage,
  isPaying,
  formId,
  onContinue,
  onBack,
}: Readonly<SummaryFooterProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  return (
    <div className="space-y-4">
      {group ? <ChargedNow group={group} billing={billing} /> : null}
      {blocked && !isLast ? (
        <p id="step-blocked" role="alert" className="text-sm text-destructive">
          {t.nav.incomplete}
        </p>
      ) : null}
      <div className="space-y-3">
        {isLast && group ? (
          <PayButton
            formId={formId}
            isPaying={isPaying}
            canPay={canManage}
            firstCharge={group.firstChargeTokens}
            billing={billing}
          />
        ) : (
          <Button
            type="button"
            size="lg"
            className="w-full shadow-none"
            disabled={!canManage}
            aria-describedby={blocked ? 'step-blocked' : undefined}
            onClick={onContinue}
          >
            {t.nav.continue}
          </Button>
        )}
        {isFirst ? null : (
          <Button type="button" variant="outline" className="w-full shadow-none" onClick={onBack}>
            {t.nav.back}
          </Button>
        )}
      </div>
    </div>
  );
}

interface NewNumberClientProps {
  isConfigured: boolean;
}

/**
 * Buying a number: find it, register it with the carrier where the country
 * requires that, then pay. The verification steps come before the payment, so
 * nobody pays for a number they can't register (ADR CALL-012).
 */
export function NewNumberClient({ isConfigured }: Readonly<NewNumberClientProps>) {
  const router = useRouter();
  const { t: i18n } = useI18n();
  const t = getTranslations('settings').phoneNumbers.newNumber;
  const { can } = usePermissions();
  const canManage = can('telephony:manage');
  const canTopUp = can('billing:manage');

  const { data: workspaceSettings, isPending: settingsPending } = useWorkspaceSettings();
  const reserveMutation = useReserveNumber();
  const buyMutation = useBuyNumber();
  const buyCredits = useBuyCredits();
  const { data: balanceData } = useCreditsBalance();
  const { data: autoTopUp } = useAutoTopUp(canTopUp);
  const updateAutoTopUp = useUpdateAutoTopUp();
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(workspaceSettings?.data as WorkspaceBillingSettings | null | undefined),
    [workspaceSettings],
  );
  const detailsGate = useBillingDetailsGate(t.confirm.billingDetailsNeeded);
  useCreditCheckoutReturn(i18n.settings.billing.creditsWallet);

  // A purchase saved before a top-up is picked up once, after coming back from its checkout.
  const [restored] = useState<PurchaseDraft | null>(() => (returnedFromCheckout() ? loadDraft() : null));
  const [chosenCountry, setChosenCountry] = useState<string | null>(restored?.country ?? null);
  const country = chosenCountry ?? defaultSearchCountry(workspaceSettings?.data?.country);
  const [numberType, setNumberType] = useState<PhoneNumberType>(restored?.numberType ?? 'local');
  const [city, setCity] = useState<CoverageCity | null>(restored?.city ?? null);
  const [group, setGroup] = useState<NumberGroup | null>(restored?.group ?? null);
  const [picked, setPicked] = useState<AvailableDid | null>(restored?.picked ?? null);
  const [reservation, setReservation] = useState<NumberReservation | null>(restored?.reservation ?? null);
  const [selection, setSelection] = useState<RegistrationSelection>({
    identityId: restored?.identityId ?? null,
    identityType: restored?.identityType ?? null,
    addressId: restored?.addressId ?? null,
  });
  const [check, setCheck] = useState<RegistrationCheck | null>(null);
  const [problems, setProblems] = useState<RegistrationProblem[]>([]);
  const [confirmValues, setConfirmValues] = useState<ConfirmValues>({
    serviceDescription: restored?.serviceDescription ?? '',
    displayName: restored?.displayName ?? '',
    autoTopUp: false,
  });
  const [insufficient, setInsufficient] = useState<InsufficientTokensDetails | null>(null);
  const [refusal, setRefusal] = useState<NumberBillingProblem | null>(null);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [reserveFailed, setReserveFailed] = useState(false);
  const [step, setStep] = useState<PurchaseStep>(restored?.step ?? 'number');
  // Continue was pressed before the step had what it needs: say so instead of leaving the button dead.
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (restored) {
      clearDraft();
      toast.info(t.restored);
    }
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const requirementId = group && group.registration !== 'none' ? group.requirementId : null;
  const requirementQuery = useRegistrationRequirement(requirementId);
  const requirement = requirementQuery.data ?? null;
  const steps = buildSteps(group, requirement, selection.identityType);

  const documents = useDocumentProgress(requirement, selection.identityType, selection.identityId, selection.addressId);

  // The number step always shows what the filters find, from the workspace's
  // own country on; a search waits until that country is known.
  const search = useNumberSearch(
    { country, numberType, cityId: city?.id },
    isConfigured && canManage && step === 'number' && (chosenCountry !== null || !settingsPending),
  );
  const result = search.data ?? null;
  const billing = result?.billing ?? CREDITS_PAY;

  const confirmFormId = useId();
  const stepFocus = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    // A new step starts at its heading, so a keyboard or screen reader person isn't left behind.
    stepFocus.current?.focus();
  }, [step]);

  const { credits, boughtTokens } = useMemo(() => {
    const parsed = creditBalanceSchema.partial().safeParse((balanceData as { data?: unknown } | undefined)?.data);
    return {
      credits: parsed.data?.currentBalance ?? null,
      boughtTokens: parsed.data?.boughtTokens ?? null,
    };
  }, [balanceData]);

  const resetPurchase = () => {
    setGroup(null);
    setPicked(null);
    setReservation(null);
    setCheck(null);
    setProblems([]);
    setInsufficient(null);
    setRefusal(null);
  };

  const handleCountryChange = (next: string) => {
    setChosenCountry(next);
    setCity(null);
    resetPurchase();
    if (!numberTypesForCountry(next).includes(numberType)) setNumberType('local');
  };

  const handleTypeChange = (next: PhoneNumberType) => {
    setNumberType(next);
    resetPurchase();
    if (!needsCity(next)) setCity(null);
  };

  const handleCityChange = (next: CoverageCity | null) => {
    setCity(next);
    resetPurchase();
  };

  const handleSelectGroup = (next: NumberGroup) => {
    if (group?.id === next.id) return;
    // Another group has another requirement: what was chosen for it doesn't carry over.
    if (group?.requirementId !== next.requirementId) {
      setSelection(EMPTY_SELECTION);
      setCheck(null);
    }
    setGroup(next);
    setPicked(null);
    setReservation(null);
    setProblems([]);
    setInsufficient(null);
    setRefusal(null);
  };

  const handlePick = (number: AvailableDid) => {
    setReserveFailed(false);
    reserveMutation.mutate(number.id, {
      onSuccess: (held) => {
        setPicked(number);
        setReservation(held);
      },
      onError: () => {
        setReserveFailed(true);
        setPicked(null);
        setReservation(null);
      },
    });
  };

  const groupNumbers = group ? (result?.numbers ?? []).filter((n) => n.groupId === group.id) : [];
  const mustPick = Boolean(result?.canPickNumber) && groupNumbers.length > 0;
  const requirementReady = requirementId === null || requirement !== null;

  const canContinue = (() => {
    if (!canManage) return false;
    if (step === 'number') return group !== null && (!mustPick || (picked !== null && !reserveMutation.isPending)) && requirementReady;
    return canLeaveStep(step, selection, documents.complete, check);
  })();

  const goTo = (target: PurchaseStep) => {
    if (target === 'check') setCheck(null);
    setBlocked(false);
    setStep(target);
  };

  const handleContinue = () => {
    if (!canContinue) {
      setBlocked(true);
      return;
    }
    goTo(nextStep(steps, step));
  };

  const draft = (): PurchaseDraft | null =>
    group
      ? {
          country,
          numberType,
          city,
          group,
          picked,
          reservation,
          identityId: selection.identityId,
          identityType: selection.identityType,
          addressId: selection.addressId,
          onetimeDocumentId: documents.progress?.onetime?.id ?? null,
          serviceDescription: confirmValues.serviceDescription,
          displayName: confirmValues.displayName,
          step: 'confirm',
        }
      : null;

  const handleTopUp = async (amount: number) => {
    const current = draft();
    if (current) saveDraft(current);
    try {
      const { url } = await buyCredits.mutateAsync({ amount, returnPath: '/settings/apps/phone-numbers/new-number' });
      if (url) window.location.href = url;
      else toast.error(i18n.settings.billing.creditsWallet.purchaseFailed);
    } catch {
      toast.error(i18n.settings.billing.creditsWallet.purchaseFailed);
    }
  };

  /** The reservation to buy with: a held number is released after a while, so hold it again if it lapsed during the steps. */
  const currentReservationId = async (): Promise<string | undefined> => {
    if (!picked || !reservation || new Date(reservation.expiresAt).getTime() > Date.now()) {
      return reservation?.reservationId;
    }
    const held = await reserveMutation.mutateAsync(picked.id);
    setReservation(held);
    return held.reservationId;
  };

  const handleBuyError = (error: unknown, retry: () => void) => {
    // The charge is invoiced, so it waits for complete billing details, then goes on.
    if (detailsGate.intercept(error, retry)) return;
    const refused = parseBillingProblem(error);
    if (refused) {
      setRefusal(refused);
      return;
    }
    const short = parseInsufficientTokens(error);
    if (short) {
      setInsufficient(short);
      return;
    }
    const incomplete = parseRegistrationIncomplete(error);
    if (incomplete) {
      // The server's own check disagrees: show what it found next to the steps and go to the check.
      setProblems(incomplete);
      setCheck({ ok: false, problems: incomplete });
      setStep('check');
      toast.error(t.confirm.incomplete);
      return;
    }
    if (isNumberTaken(error)) {
      // Someone else got the number first: pick again, from what is left.
      setPicked(null);
      setReservation(null);
      setStep('number');
      void search.refetch();
      toast.error(t.confirm.numberTaken);
      return;
    }
    if (isOrderingUnavailable(error)) {
      // Not this number's fault: another pick fails the same way, so the choice stays.
      toast.error(t.confirm.orderingUnavailable);
      return;
    }
    toast.error(t.confirm.buyFailed);
  };

  /** The number is ordered whatever comes of this: a failed switch only says so. */
  const turnOnAutoTopUp = async () => {
    if (!canOfferAutoTopUp(autoTopUp)) return;
    try {
      await updateAutoTopUp.mutateAsync({ enabled: true, threshold: autoTopUp.threshold, amount: autoTopUp.amount });
    } catch {
      toast.error(i18n.settings.billing.creditsWallet.autoTopUp.saveFailed);
    }
  };

  const handlePay = async (values: ConfirmValues) => {
    if (!group) return;
    setInsufficient(null);
    setRefusal(null);
    try {
      const reservationId = await currentReservationId();
      const bought = await buyMutation.mutateAsync(
        purchaseInput({
          group,
          country,
          picked,
          reservationId,
          selection,
          onetimeDocumentId: documents.progress?.onetime?.id,
          values,
        }),
      );
      clearDraft();
      toast.success(orderedMessage(bought.status, t.confirm));
      if (values.autoTopUp) await turnOnAutoTopUp();
      router.push('/settings/apps/phone-numbers');
    } catch (error) {
      handleBuyError(error, () => void handlePay(values));
    }
  };

  const isPaying = buyMutation.isPending || reserveMutation.isPending || updateAutoTopUp.isPending;

  const handleCheckChange = useCallback((next: RegistrationCheck | null) => {
    setCheck(next);
    setProblems(next && !next.ok ? next.problems : []);
  }, []);

  const body = (() => {
    switch (step) {
      case 'number':
        return (
          <NumberStep
            country={country}
            onCountryChange={handleCountryChange}
            numberType={numberType}
            onNumberTypeChange={handleTypeChange}
            city={city}
            onCityChange={handleCityChange}
            isSearching={search.isLoading}
            searchFailed={search.isError}
            onRetrySearch={() => void search.refetch()}
            result={result}
            selectedGroup={group}
            onSelectGroup={handleSelectGroup}
            picked={picked}
            onPick={handlePick}
            isReserving={reserveMutation.isPending}
            reserveFailed={reserveFailed}
            reservation={reservation}
            canManageBilling={canTopUp}
          />
        );
      case 'confirm':
        return group ? (
          <ConfirmStep
            group={group}
            formId={confirmFormId}
            serviceDescriptionRequired={requirement?.serviceDescriptionRequired ?? false}
            values={confirmValues}
            onValuesChange={setConfirmValues}
            billing={billing}
            refusal={refusal}
            boughtTokens={boughtTokens}
            autoTopUp={canOfferAutoTopUp(autoTopUp) ? autoTopUp : null}
            canTopUp={canTopUp}
            onTopUp={() => setTopUpOpen(true)}
            insufficient={insufficient}
            isPaying={isPaying}
            onPay={(values) => void handlePay(values)}
          />
        ) : null;
      default:
        if (!requirement) {
          return requirementQuery.isError ? <ErrorBanner error={t.search.searchFailed} /> : <InlineSpinner />;
        }
        return (
          <RegistrationStepBody
            step={step}
            requirement={requirement}
            selection={selection}
            onSelectionChange={(next) => {
              // Another identity or address makes an earlier check void.
              if (next.identityId !== selection.identityId || next.addressId !== selection.addressId) setCheck(null);
              setSelection(next);
            }}
            areaName={group?.areaName ?? city?.areaName ?? null}
            searchCity={city}
            check={check}
            onCheckChange={handleCheckChange}
            problems={problems}
            onFix={goTo}
          />
        );
    }
  })();

  const isLast = step === steps.at(-1);

  // The purchase summary beside the steps, as when buying a domain in WeldHost:
  // what is bought, what is charged now, and the buttons that go on.
  const summary = group ? (
    <PurchaseSummary
      group={group}
      picked={picked}
      country={country}
      billing={billing}
      credits={credits}
      boughtTokens={boughtTokens}
    />
  ) : null;

  const footer = (
    <SummaryFooter
      group={group}
      billing={billing}
      isFirst={step === 'number'}
      isLast={isLast}
      blocked={blocked}
      canManage={canManage}
      isPaying={isPaying}
      formId={confirmFormId}
      onContinue={handleContinue}
      onBack={() => goTo(previousStep(steps, step))}
    />
  );

  return (
    <>
      <CheckoutLayout
        title={t.title}
        subtitle={t.subtitle}
        summaryTitle={t.summaryTitle}
        summary={summary}
        footer={footer}
      >
        {!isConfigured ? <InfoBanner variant="warning">{t.notConfigured}</InfoBanner> : null}
        {!canManage ? <InfoBanner variant="warning">{t.nav.noPermission}</InfoBanner> : null}

        {/* The number step is the search on the page, like WeldHost's; the registration steps are forms in a card. */}
        <div
          ref={stepFocus}
          tabIndex={-1}
          className={cn(
            'outline-none',
            step !== 'number' && 'rounded-lg border border-border bg-background p-4 md:p-6',
          )}
        >
          {body}
        </div>
      </CheckoutLayout>

      <BuyCreditsDialog
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        balance={boughtTokens ?? 0}
        pending={buyCredits.isPending}
        onBuy={(amount) => void handleTopUp(amount)}
      />
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
    </>
  );
}
