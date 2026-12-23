import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { creditBalanceSchema } from '@weldsuite/app-api-client/schemas/credits';
import type {
  AvailableDid,
  BuyNumberInput,
  CoverageCity,
  InsufficientTokensDetails,
  NumberGroup,
  NumberReservation,
  NumberSearchResult,
  PhoneNumberType,
  RegistrationCheck,
  RegistrationProblem,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { StepIndicator } from '@weldsuite/ui/components/step-indicator';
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
  useRegistrationRequirement,
  useReserveNumber,
  useSearchNumbers,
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
  problemsByStep,
  type PurchaseStep,
} from '@/lib/telephony/registration';
import { ConfirmStep, type ConfirmValues } from './confirm-step';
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

  const { data: workspaceSettings } = useWorkspaceSettings();
  const searchMutation = useSearchNumbers();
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
  const [result, setResult] = useState<NumberSearchResult | null>(null);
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
  const [searchFailed, setSearchFailed] = useState(false);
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

  const grouped = useMemo(() => problemsByStep(problems), [problems]);
  const stepLabels = t.steps as Record<string, string>;
  const indicatorSteps = steps.map((id) => ({
    id,
    label: stepLabels[id] ?? id,
    attention: id !== 'number' && id !== 'confirm' && Boolean(grouped[id]?.length),
  }));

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
    setResult(null);
    resetPurchase();
    if (!numberTypesForCountry(next).includes(numberType)) setNumberType('local');
  };

  const handleTypeChange = (next: PhoneNumberType) => {
    setNumberType(next);
    setResult(null);
    resetPurchase();
    if (!needsCity(next)) setCity(null);
  };

  const handleSearch = () => {
    setSearchFailed(false);
    setResult(null);
    resetPurchase();
    searchMutation.mutate(
      { country, numberType, ...(needsCity(numberType) && city ? { cityId: city.id } : {}) },
      {
        onSuccess: (answer) => setResult(answer),
        onError: () => setSearchFailed(true),
      },
    );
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
      // Someone else got the number first: pick again.
      setPicked(null);
      setReservation(null);
      setStep('number');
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
            onCityChange={setCity}
            onSearch={handleSearch}
            isSearching={searchMutation.isPending}
            searchFailed={searchFailed}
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
            picked={picked}
            country={country}
            numberType={group.numberType}
            serviceDescriptionRequired={requirement?.serviceDescriptionRequired ?? false}
            values={confirmValues}
            onValuesChange={setConfirmValues}
            billing={result?.billing ?? CREDITS_PAY}
            refusal={refusal}
            credits={credits}
            boughtTokens={boughtTokens}
            autoTopUp={canOfferAutoTopUp(autoTopUp) ? autoTopUp : null}
            canTopUp={canTopUp}
            onTopUp={() => setTopUpOpen(true)}
            insufficient={insufficient}
            isPaying={buyMutation.isPending || reserveMutation.isPending || updateAutoTopUp.isPending}
            canPay={canManage}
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

  return (
    <div className="@container mx-auto w-full max-w-3xl space-y-6">
      <div className="space-y-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 text-muted-foreground"
          onClick={() => router.push('/settings/apps/phone-numbers')}
        >
          <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t.backToNumbers}
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-muted-foreground">{t.subtitle}</p>
      </div>

      {!isConfigured ? <InfoBanner variant="warning">{t.notConfigured}</InfoBanner> : null}

      <StepIndicator
        steps={indicatorSteps}
        current={step}
        label={t.steps.label}
        completedLabel={t.steps.completed}
        attentionLabel={t.steps.attention}
        onSelect={(id) => goTo(id as PurchaseStep)}
      />

      <div
        ref={stepFocus}
        tabIndex={-1}
        className="rounded-lg border border-border bg-background p-4 outline-none md:p-6"
      >
        {body}
      </div>

      {blocked && !isLast ? (
        <p id="step-blocked" role="alert" className="text-sm text-destructive">
          {t.nav.incomplete}
        </p>
      ) : null}

      {!canManage ? <InfoBanner variant="warning">{t.nav.noPermission}</InfoBanner> : null}

      {!isLast ? (
        <div className="flex justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={step === 'number'}
            onClick={() => goTo(previousStep(steps, step))}
          >
            {t.nav.back}
          </Button>
          <Button type="button" disabled={!canManage} aria-describedby={blocked ? 'step-blocked' : undefined} onClick={handleContinue}>
            {t.nav.continue}
          </Button>
        </div>
      ) : (
        <div className="flex justify-start">
          <Button type="button" variant="outline" onClick={() => goTo(previousStep(steps, step))}>
            {t.nav.back}
          </Button>
        </div>
      )}

      <BuyCreditsDialog
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        balance={boughtTokens ?? 0}
        pending={buyCredits.isPending}
        onBuy={(amount) => void handleTopUp(amount)}
      />
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
    </div>
  );
}
