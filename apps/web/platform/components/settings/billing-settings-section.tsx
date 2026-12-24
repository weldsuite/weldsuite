
import { useTranslations } from '@weldsuite/i18n/client';
import { useI18n } from '@/lib/i18n/provider';
import { useEffect, useMemo, useState, memo, type ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { Alert, AlertDescription } from '@weldsuite/ui/components/alert';
import { Separator } from '@weldsuite/ui/components/separator';
import { Dialog, DialogContent } from '@weldsuite/ui/components/dialog';
import { AlertCircle, Loader2, FileText, ArrowLeft, Download, Check, Plus, Minus, Users, Info, X } from 'lucide-react';
import NumberFlow from '@number-flow/react';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Slider } from '@weldsuite/ui/components/slider';
import { ScrollArea } from '@weldsuite/ui/components/scroll-area';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { cn } from '@/lib/utils';
import { EnterpriseContactForm } from '@/components/billing/enterprise-contact-form';
import { Billing } from '@/lib/api/types/apps/billing.types';
import { formatLocalized, getIntlLocale } from '@/lib/i18n/date-locale';
import { toast } from 'sonner';
import {
  usePlanLimits,
  useInvoices,
  useChangePlan,
  useUpdateSeats,
  useSeatPrice,
  useBillingVat,
  useRefreshBillingVat,
  useSubscription,
} from '@/hooks/queries/use-billing-queries';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import {
  billedSeats,
  formatPlanPrice,
  hasRunningPlan,
  markInclVat,
  planCharge,
  planPeopleText,
  planVatLabel,
  plansVatNote,
  vatHint,
} from './plan-pricing';
import { ConsumerOrderTerms, useOrderButtonText } from '@/components/billing/consumer-order';
import { ManageSeatsDialog } from '@/components/billing/manage-seats';
import { useAppApiClient } from '@/lib/api/use-app-api';
import {
  annualSavingPercent,
  annualSavingSummary,
  fillTemplate,
  isFreeSlug,
  offeredPlans,
  planCardFeatures,
  planGridLineLeft,
  planIncludesApp,
  yearlyPriceOf,
} from './plan-features';
import { PlanComparisonSections } from './plan-comparison';
import { useLockedAppsConfirm } from '@/components/billing/use-locked-apps-confirm';
import { useAvailableApps, useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { AppIcon } from '@/components/app-icon';
import type { BillingInvoiceResponse } from '@/lib/api/domains/billing';
import type { PartnerPublicInfo, PartnerTerritoryErrorDetails } from '@weldsuite/app-api-client/schemas/partners';
import { PartnerContactLinks, PartnerLogo } from '@/components/partner/partner-contact';
import { TerritoryDialog } from '@/components/partner/territory-screen';
import { territoryErrorDetails } from '@/lib/partner/api-errors';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import { useInvoiceLinkClick } from '@/hooks/use-invoice-document';
import { billingProvider } from '@/lib/edition';
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import {
  billingDetailsFromSettings,
  type WorkspaceBillingSettings,
} from '@/app/settings/billing/billing-details';
import { getLocale } from '@weldsuite/i18n';
import { SettingsPlansSkeleton } from '@/app/settings/skeletons';

type InvoiceInfo = BillingInvoiceResponse;

type ViewMode = 'overview' | 'plans' | 'invoices' | 'invoice-detail';

// Prices come in the caller's country currency (see plans-page in app-api).
const planCurrency = (plan: Billing.BillingPlan) => plan.currency || 'USD';

/**
 * The billing-cycle toggle label, from the real plan prices: "Save 14%" when
 * every discounted plan saves the same, "Save up to 14%" when they differ.
 */
function annualSavingLabel(
  plans: Billing.BillingPlan[],
  t: (key: string, values?: Record<string, string | number>) => string,
  upToTemplate: string,
): string | null {
  const { percent, isRange } = annualSavingSummary(plans);
  if (percent <= 0) return null;
  return isRange
    ? fillTemplate(upToTemplate, { percent })
    : t('sweep.settings.billing.savePercent', { percent });
}

// Monthly email credit options
const EMAIL_CREDIT_OPTIONS = [
  { value: 0, label: '0' },
  { value: 10000, label: '10k' },
  { value: 25000, label: '25k' },
  { value: 50000, label: '50k' },
  { value: 100000, label: '100k' },
  { value: 250000, label: '250k' },
  { value: 500000, label: '500k' },
  { value: 1000000, label: '1M' },
];

// Price per credit: $0.0012 = 0.12 US cents
const PRICE_PER_CREDIT_CENTS = 0.12;

/** Currency the email credit rate above is set in. */
const EMAIL_PRICE_CURRENCY = 'USD';

/**
 * Monthly price of `creditCount` extra emails in `currency` cents. The rate
 * only exists in USD, so for a plan priced in another currency (per-country
 * pricing) there is no amount to show: `null`, and the add-on stays out of
 * the subtotal instead of being labelled in a currency it isn't priced in.
 */
const getEmailPrice = (_planName: string, creditCount: number, currency: string): number | null => {
  if (creditCount <= 0) return 0;
  if (currency !== EMAIL_PRICE_CURRENCY) return null;
  return Math.round(creditCount * PRICE_PER_CREDIT_CENTS);
};

/**
 * Mollie's checkout summary below the subtotal (ADR BILL-014, decision 6):
 * the VAT number with a link to change it, the VAT the billing details lead
 * to (`GET /billing/vat`, VIES asked) and the total with VAT. Before VIES
 * answers, or if the route fails, VAT reads as calculated at checkout.
 */
function MollieVatSummary({
  subtotal,
  priceIncludesVat,
  currency,
  cycleLabel,
  onEditBillingDetails,
}: Readonly<{
  /** In cents: before VAT, unless `priceIncludesVat`. */
  subtotal: number;
  priceIncludesVat: boolean;
  currency: string;
  cycleLabel: string;
  onEditBillingDetails: () => void;
}>) {
  const t = useTranslations();
  const { t: i18n, language, format: fill } = useI18n();
  const m = i18n.settings.billing.mollie;
  const { data: preview, isLoading, isError } = useBillingVat(true);
  const vat = preview?.vat ?? null;
  const { tax, total } = planCharge({ priceIncludesVat }, subtotal, vat?.rateBps);
  const hint = preview ? vatHint(preview, language, m, fill) : null;

  let vatValue: ReactNode;
  if (isLoading) {
    vatValue = <span className="text-muted-foreground text-xs">{m.vatChecking}</span>;
  } else if (isError || !preview) {
    vatValue = <span className="text-muted-foreground text-xs">{t('sweep.settings.billing.checkout.calculatedAtCheckout')}</span>;
  } else if (tax === null) {
    vatValue = (
      <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={onEditBillingDetails}>
        {m.vatNeedsDetails}
      </Button>
    );
  } else {
    vatValue = <span className="font-medium">{formatPlanPrice(tax, currency)}</span>;
  }

  return (
    <>
      <div className="flex justify-between items-center gap-2 text-sm">
        <span>{i18n.settings.billing.vatNumber}</span>
        <span className="flex items-center gap-2 min-w-0">
          <span className={cn('truncate', !preview?.vatNumber && 'text-muted-foreground text-xs')}>
            {preview?.vatNumber ?? i18n.settings.billing.notProvided}
          </span>
          <Button type="button" variant="link" className="h-auto p-0 text-xs shrink-0" onClick={onEditBillingDetails}>
            {preview?.vatNumber ? i18n.common.actions.edit : i18n.common.actions.add}
          </Button>
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex justify-between text-sm">
          <span>{planVatLabel({ priceIncludesVat }, vat?.rateBps, language, i18n.settings.billing, fill)}</span>
          {vatValue}
        </div>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>

      <Separator />

      <div className="flex justify-between text-sm">
        <span>
          {tax === null && !priceIncludesVat ? t('sweep.settings.billing.subtotal') : m.totalInclVat} / {cycleLabel}
        </span>
        <span className="font-semibold">{formatPlanPrice(total, currency)}</span>
      </div>
    </>
  );
}

/**
 * The checkout summary below the subtotal: Mollie's VAT and total including
 * VAT; on Stripe, tax calculated at checkout and the subtotal per cycle.
 */
function CheckoutTotals({
  subtotal,
  priceIncludesVat,
  currency,
  cycleLabel,
  onEditBillingDetails,
}: Readonly<{
  subtotal: number;
  priceIncludesVat: boolean;
  currency: string;
  cycleLabel: string;
  onEditBillingDetails: () => void;
}>) {
  const t = useTranslations();
  if (billingProvider() === 'mollie') {
    return (
      <MollieVatSummary
        subtotal={subtotal}
        priceIncludesVat={priceIncludesVat}
        currency={currency}
        cycleLabel={cycleLabel}
        onEditBillingDetails={onEditBillingDetails}
      />
    );
  }
  return (
    <>
      <div className="flex justify-between text-sm">
        <span>{t('sweep.settings.billing.tax')}</span>
        <span className="text-muted-foreground text-xs">{t('sweep.settings.billing.checkout.calculatedAtCheckout')}</span>
      </div>

      <Separator />

      <div className="flex justify-between text-sm">
        <div className="flex items-center gap-1">
          <span>{t('sweep.settings.billing.subtotal')} / {cycleLabel}</span>
          <TooltipProvider delayDuration={0}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Info className="h-3.5 w-3.5 text-muted-foreground" />
              </TooltipTrigger>
              <TooltipContent side="top">
                <p className="text-xs">{t('sweep.settings.billing.checkout.finalPriceNotice')}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <span className="font-semibold">{formatPlanPrice(subtotal, currency)}</span>
      </div>
    </>
  );
}

/** The seats of the checkout. A flat price has none to choose, only the people it covers. */
function CheckoutSeats({
  plan,
  seatCount,
  minSeats,
  onSeatCountChange,
}: Readonly<{
  plan: Billing.BillingPlan;
  seatCount: number;
  minSeats: number;
  onSeatCountChange: (count: number) => void;
}>) {
  const t = useTranslations();
  const { t: i18n } = useI18n();
  if (plan.flatPrice) {
    const planPrice = i18n.settings.billing.planPrice;
    return (
      <div className="space-y-2">
        <Label className="text-sm text-muted-foreground">{planPrice.people}</Label>
        <p className="px-4 py-3 border rounded-lg text-sm">{planPeopleText(plan, planPrice)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Label className="text-sm text-muted-foreground">{t('sweep.settings.billing.seats')}</Label>
      <div className="flex items-center justify-between px-4 py-3 border rounded-lg">
        <div>
          <p className="text-sm font-medium">{t('sweep.settings.billing.seats')}</p>
          <p className="text-sm text-muted-foreground">
            {plan.maxMembers != null
              ? t('sweep.settings.billing.checkout.upToSeatsOnPlan', { max: plan.maxMembers, name: plan.name })
              : t('sweep.settings.billing.checkout.purchaseAdditionalSeats')}
          </p>
        </div>
        <div className="flex items-center border rounded-md overflow-hidden">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="w-8 h-8 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
            onClick={() => onSeatCountChange(Math.max(minSeats, seatCount - 1))}
            disabled={seatCount <= minSeats}
          >
            <Minus className="h-4 w-4" />
          </Button>
          <span className="w-8 text-center text-sm font-medium">{seatCount}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="w-8 h-8 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
            onClick={() => onSeatCountChange(plan.maxMembers != null ? Math.min(plan.maxMembers, seatCount + 1) : seatCount + 1)}
            disabled={plan.maxMembers != null && seatCount >= plan.maxMembers}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

// Extracted checkout dialog to prevent re-renders of the massive comparison table
const CheckoutDialog = memo(function CheckoutDialog({
  selectedPlan,
  onClose,
  minSeats,
  onConfirmCheckout,
  onEditBillingDetails,
  processing,
}: Readonly<{
  selectedPlan: Billing.BillingPlan | null;
  onClose: () => void;
  minSeats: number;
  onConfirmCheckout: (plan: Billing.BillingPlan, seats: number, billingCycle: 'monthly' | 'annually') => void;
  /** Opens the billing details dialog (Mollie: the VAT number in the summary). */
  onEditBillingDetails: () => void;
  processing: boolean;
}>) {
  const [seatCount, setSeatCount] = useState(1);
  const [emailCredits, setEmailCredits] = useState(0);
  const [sliderIndex, setSliderIndex] = useState(0);
  // Monthly first: the smaller commitment. Annual is one click away, with its saving.
  const [checkoutBillingCycle, setCheckoutBillingCycle] = useState<'monthly' | 'annually'>('monthly');
  const t = useTranslations();
  const { t: i18n, format: fillText } = useI18n();
  // During the free trial a change applies at once and costs nothing until the trial ends.
  const { data: liveSubscription } = useSubscription();
  // A private person's order: a button that mentions paying, and its terms above it.
  const order = liveSubscription?.consumer?.order ?? null;
  const orderButtonText = useOrderButtonText();
  const trialChangeEnds = liveSubscription?.status === 'trialing' ? liveSubscription.trialEndsAt : null;

  // Reset state when plan changes
  useEffect(() => {
    if (selectedPlan) {
      setSeatCount(Math.min(Math.max(1, minSeats), selectedPlan.maxMembers ?? Infinity));
      setEmailCredits(0);
      setSliderIndex(0);
      setCheckoutBillingCycle('monthly');
    }
  }, [selectedPlan, minSeats]);

  if (!selectedPlan) return null;

  const cycleOption = (price: string, flatOption: string, perUserKey: string) =>
    selectedPlan.flatPrice ? fillText(flatOption, { price }) : t(perUserKey, { price });

  const exceedsMaxMembers = selectedPlan.maxMembers != null && minSeats > selectedPlan.maxMembers;

  const isBillingAnnual = checkoutBillingCycle === 'annually';
  const currency = planCurrency(selectedPlan);
  const annualSaving = annualSavingPercent(selectedPlan);
  const monthlyPricePerSeat = selectedPlan.monthlyPrice;
  const annualPricePerSeat = yearlyPriceOf(selectedPlan);
  const pricePerSeat = isBillingAnnual ? annualPricePerSeat : monthlyPricePerSeat;
  const creditsPriceMonthly = getEmailPrice(selectedPlan.name, emailCredits, currency);
  let creditsPrice = creditsPriceMonthly;
  if (creditsPriceMonthly !== null && isBillingAnnual) creditsPrice = creditsPriceMonthly * 12;
  const flat = !!selectedPlan.flatPrice;
  const planPrice = i18n.settings.billing.planPrice;
  const seats = billedSeats(selectedPlan, seatCount);
  const seatsTotal = pricePerSeat * seats;
  const subtotal = seatsTotal + (creditsPrice ?? 0);
  const orderCycle = isBillingAnnual ? 'yearly' : 'monthly';
  const orderAmount = formatPlanPrice(subtotal, currency);
  let creditsPriceMonthlyLabel = t('sweep.settings.billing.checkout.included');
  if (creditsPriceMonthly === null) creditsPriceMonthlyLabel = t('sweep.settings.billing.checkout.pricedSeparately');
  else if (creditsPriceMonthly > 0) creditsPriceMonthlyLabel = `${formatPlanPrice(creditsPriceMonthly, currency)}/${t('sweep.settings.billing.month')}`;

  return (
    <Dialog open={!!selectedPlan} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[840px] h-[600px] p-0 overflow-hidden gap-0 flex flex-col" showCloseButton={false}>
        {/* Header */}
        <div className="flex items-center px-4 h-[55px] border-b shrink-0">
          <h2 className="text-sm font-semibold flex-1">{t('sweep.settings.billing.checkout.title')}</h2>
          <Button variant="ghost" size="icon" className="h-5 w-5" onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* Left side - Configuration */}
          <ScrollArea className="flex-1">
            <div className="p-6 space-y-6">
              {/* Plan header */}
              <div>
                <h3 className="text-sm font-semibold leading-none">{t('sweep.settings.billing.checkout.upgradeTo', { name: selectedPlan.name })}</h3>
                <Button
                  type="button"
                  variant="link"
                  className="text-xs text-muted-foreground underline hover:text-foreground transition-colors leading-none mt-0.5 p-0 h-auto"
                  onClick={onClose}
                >
                  {t('settings.billing.changePlan')}
                </Button>
              </div>

              {/* Billing period */}
              <div className="space-y-2">
                <Label className="text-sm text-muted-foreground">{t('sweep.settings.billing.checkout.billingPeriod')}</Label>
                <Select value={checkoutBillingCycle} onValueChange={(v) => setCheckoutBillingCycle(v as 'monthly' | 'annually')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" sideOffset={4}>
                    <SelectItem value="monthly">
                      {cycleOption(formatPlanPrice(monthlyPricePerSeat, currency), planPrice.monthlyOption, 'sweep.settings.billing.checkout.monthlyPrice')}
                    </SelectItem>
                    <SelectItem value="annually">
                      <div className="flex items-center gap-2">
                        <span>{cycleOption(formatPlanPrice(Math.round(annualPricePerSeat / 12), currency), planPrice.annuallyOption, 'sweep.settings.billing.checkout.annuallyPrice')}</span>
                        {annualSaving > 0 && (
                          <Badge variant="secondary" className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-400 text-xs rounded-sm">{t('sweep.settings.billing.savePercent', { percent: annualSaving })}</Badge>
                        )}
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <CheckoutSeats plan={selectedPlan} seatCount={seatCount} minSeats={minSeats} onSeatCountChange={setSeatCount} />

              {/* Monthly Emails */}
              <div className="space-y-2">
                <Label className="text-sm text-muted-foreground">{t('sweep.settings.billing.checkout.monthlyEmails')}</Label>
                <div className="p-4 border rounded-lg space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium">{t('sweep.settings.billing.checkout.extraMonthlyEmails')}</p>
                      <span className="text-sm font-medium">
                        {creditsPriceMonthlyLabel}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {t('sweep.settings.billing.checkout.emailsIncludedOnPlan', { count: selectedPlan.emailsPerMonth?.toLocaleString(getIntlLocale(getLocale())) || '1,000', name: selectedPlan.name })}
                      {emailCredits > 0 && <span className="text-blue-600 dark:text-blue-400"> + {(emailCredits / 1000).toFixed(0)}k/{t('sweep.settings.billing.month')}</span>}
                    </p>
                  </div>

                  {/* Slider */}
                  <div className="space-y-2 pt-2">
                    <Slider
                      value={[sliderIndex]}
                      min={0}
                      max={EMAIL_CREDIT_OPTIONS.length - 1}
                      step={1}
                      onValueChange={(values) => {
                        setSliderIndex(values[0]);
                        setEmailCredits(EMAIL_CREDIT_OPTIONS[values[0]].value);
                      }}
                    />
                    <div className="relative h-5 mt-1 mx-[10px]">
                      {EMAIL_CREDIT_OPTIONS.map((option, index) => {
                        const totalStops = EMAIL_CREDIT_OPTIONS.length - 1;
                        const position = (index / totalStops) * 100;
                        return (
                          <Button
                            key={option.value}
                            type="button"
                            variant="ghost"
                            onClick={() => { setSliderIndex(index); setEmailCredits(option.value); }}
                            className={cn(
                              "absolute text-xs transition-colors whitespace-nowrap -translate-x-1/2 h-auto p-0",
                              emailCredits === option.value
                                ? "text-primary font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                            style={{ left: `${position}%` }}
                          >
                            {option.label}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </ScrollArea>

          {/* Right side - Summary */}
          <div className="w-[344px] border-l bg-muted/30 p-6 flex flex-col">
            <div className="flex-1 space-y-4">
              {/* Seats line item */}
              <div className="flex justify-between text-sm">
                <div>
                  <p>{flat ? selectedPlan.name : t('sweep.settings.billing.checkout.seatsLine', { count: seatCount, name: selectedPlan.name })}</p>
                  <p className="text-muted-foreground text-xs">
                    ({t('sweep.settings.billing.checkout.atPricePerCycle', { price: formatPlanPrice(pricePerSeat, currency), cycle: isBillingAnnual ? t('sweep.settings.billing.year') : t('sweep.settings.billing.month') })})
                  </p>
                </div>
                <span className="font-medium">{formatPlanPrice(seatsTotal, currency)}</span>
              </div>

              {/* Email credits line item */}
              {emailCredits > 0 && (
                <div className="flex justify-between text-sm">
                  <div>
                    <p>{t('sweep.settings.billing.checkout.extraEmailsLine', { count: (emailCredits / 1000).toFixed(0) })}</p>
                    {creditsPrice !== null && (
                      <p className="text-muted-foreground text-xs">
                        ({t('sweep.settings.billing.checkout.atPricePerCycle', { price: formatPlanPrice(creditsPrice, currency), cycle: isBillingAnnual ? t('sweep.settings.billing.year') : t('sweep.settings.billing.month') })})
                      </p>
                    )}
                  </div>
                  <span className="font-medium">
                    {creditsPrice === null ? t('sweep.settings.billing.checkout.pricedSeparately') : formatPlanPrice(creditsPrice, currency)}
                  </span>
                </div>
              )}

              <Separator />

              <div className="flex justify-between text-sm">
                <span>{t('sweep.settings.billing.subtotal')}</span>
                <span className="font-medium">{formatPlanPrice(subtotal, currency)}</span>
              </div>

              <CheckoutTotals
                subtotal={subtotal}
                priceIncludesVat={!!selectedPlan.priceIncludesVat}
                currency={currency}
                cycleLabel={isBillingAnnual ? t('sweep.settings.billing.year') : t('sweep.settings.billing.month')}
                onEditBillingDetails={onEditBillingDetails}
              />
            </div>

            {trialChangeEnds && (
              <InfoBanner variant="info" className="mt-4">
                {fillText(i18n.settings.billing.trialNoChargeChange, { date: formatDate(trialChangeEnds) })}
              </InfoBanner>
            )}

            {/* Warning when current members exceed target plan's max */}
            {exceedsMaxMembers && (
              <Alert variant="destructive" className="mt-4">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  {t('sweep.settings.billing.checkout.exceedsMaxMembers', { count: minSeats, name: selectedPlan.name, max: selectedPlan.maxMembers, removeCount: minSeats - (selectedPlan.maxMembers ?? 0) })}
                </AlertDescription>
              </Alert>
            )}

            {order && (
              <ConsumerOrderTerms
                className="mt-4"
                order={order}
                cycle={orderCycle}
                amount={orderAmount}
                firstPayment="now"
                isChange={hasRunningPlan(liveSubscription)}
              />
            )}

            {/* Checkout button */}
            <Button
              className="w-full mt-6 h-auto min-h-10 whitespace-normal"
              size="lg"
              onClick={() => onConfirmCheckout(selectedPlan, seats, checkoutBillingCycle)}
              disabled={processing || exceedsMaxMembers}
            >
              {processing ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />{t('sweep.settings.billing.checkout.redirecting')}</>
              ) : (
                <>
                  {order
                    ? orderButtonText(order, orderCycle, orderAmount, 'now')
                    : t('sweep.settings.billing.checkout.continueToCheckout')}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
});

type PlanLimitsInfo = Billing.PlanLimits | null;

const formatCurrency = (cents: number) => {
  return new Intl.NumberFormat(getIntlLocale(getLocale()), {
    style: 'currency',
    currency: 'USD'
  }).format(cents / 100);
};

const formatDate = (date: Date | string | null | undefined) => {
  // Invoice periods are nullable. Without this guard `new Date(null)` renders
  // the epoch ("Jan 01, 1970") rather than signalling a missing value.
  if (!date) return '—';
  const dateObj = typeof date === 'string' ? new Date(date) : date;
  return formatLocalized(dateObj, 'MMM dd, yyyy');
};

const isContactPlan = (plan: Billing.BillingPlan) =>
  plan.requiresContact || plan.name.toLowerCase() === 'enterprise';

/**
 * No price to show: the plan is on request in the caller's country (admin
 * console → Plan pricing), or a sales-led plan that carries no price.
 */
const hasNoPublicPrice = (plan: Billing.BillingPlan) =>
  plan.priceOnRequest === true || (isContactPlan(plan) && plan.monthlyPrice === 0);

// Free is no longer offered (ADR BILL-020) and POST /billing/checkout rejects
// it, so it is only ever shown as the current plan of a workspace still on it
// (`offeredPlans`), never as a target.
const isFreePlan = (plan: Billing.BillingPlan) => isFreeSlug(plan.slug);

const isPlanCurrent = (currentApiPlan: Billing.BillingPlan | undefined, plan: Billing.BillingPlan) => {
  return currentApiPlan?.id === plan.id;
};

const getPlanButtonText = (
  t: ReturnType<typeof useTranslations>,
  currentApiPlan: Billing.BillingPlan | undefined,
  plan: Billing.BillingPlan,
) => {
  if (currentApiPlan?.id === plan.id) return t('settings.billing.currentPlan');
  if (!currentApiPlan) return t('sweep.settings.billing.getStarted');
  // Ladder position, not price: an on-request plan carries no price.
  if (plan.displayOrder < currentApiPlan.displayOrder) return t('sweep.settings.billing.downgrade');
  if (plan.displayOrder > currentApiPlan.displayOrder) return t('sweep.settings.billing.upgrade');
  return t('sweep.settings.billing.getStarted');
};

// The plans-page payload marks the Scale plan as highlighted. Free is listed
// only to a workspace on it.
const plansToShow = (plans: Billing.BillingPlan[] | undefined, currentPlanId: string | null | undefined) =>
  offeredPlans(plans || [], currentPlanId).map(p => ({
    ...p,
    highlighted: p.highlighted || p.slug === 'scale',
  }));

function InvoiceStatusBadge({ status }: Readonly<{ status: string }>) {
  const t = useTranslations();
  if (status === 'paid' || status === 'succeeded') {
    return (
      <Badge variant="default" className="bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-400">
        {t('settings.billing.paid')}
      </Badge>
    );
  }
  if (status === 'pending') {
    return <Badge variant="secondary">{t('sweep.settings.billing.status.pending')}</Badge>;
  }
  if (status === 'failed') {
    return <Badge variant="destructive">{t('sweep.settings.billing.status.failed')}</Badge>;
  }
  return <Badge variant="outline">{status}</Badge>;

}

/**
 * The apps every offered plan includes, from the app catalog (the same list as
 * the App Store) with the registry's icons. Apps that are on request only are
 * left out; the comparison table has what each plan adds.
 */
function IncludedApps({ plans }: Readonly<{ plans: Billing.BillingPlan[] }>) {
  const t = useTranslations();
  const { data: apps = [] } = useAvailableApps();
  const included = apps.filter(
    (app) => !app.requiresApproval && plans.every((plan) => planIncludesApp(plan, app.code)),
  );
  if (included.length === 0) return null;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-sm font-medium text-muted-foreground">{t('sweep.settings.billing.appsIncluded')}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {included.map((app) => (
          <div key={app.code} className="relative group">
            <div className="w-8 h-8 flex items-center justify-center border rounded-[10px] bg-card hover:border-muted-foreground/30 transition-colors cursor-default">
              <AppIcon icon={app.code} className="h-4 w-4 object-contain" />
            </div>
            {/* Tooltip */}
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-150 z-10 pointer-events-none">
              <div className="bg-foreground text-background text-xs rounded-lg py-2 px-3 whitespace-nowrap">
                <div className="font-medium">{app.name}</div>
              </div>
              <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-foreground" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PlansHeaderBar({
  plans,
  isAnnual,
  onToggleAnnual,
  annualSavingText,
}: Readonly<{
  plans: Billing.BillingPlan[];
  isAnnual: boolean;
  onToggleAnnual: () => void;
  /** "Save 14%" / "Save up to 14%" from the real prices; null hides the label. */
  annualSavingText: string | null;
}>) {
  const t = useTranslations();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 mb-[18px] min-h-[53px] px-4 py-2.5 md:px-5 bg-card rounded-2xl border">
      {/* App icons */}
      <IncludedApps plans={plans} />

      {/* Annual/Monthly toggle */}
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <span className={cn('text-sm font-medium', isAnnual && 'text-muted-foreground')}>{t('sweep.settings.billing.monthly')}</span>
        <Button
          variant="ghost"
          onClick={onToggleAnnual}
          className={`relative w-8 h-5 rounded-full transition-colors p-0 ${
            isAnnual ? 'bg-foreground' : 'bg-muted-foreground/20'
          }`}
        >
          <span
            className={`absolute top-1 left-1 w-3 h-3 bg-background rounded-full transition-transform ${
              isAnnual ? 'translate-x-3' : 'translate-x-0'
            }`}
          />
        </Button>
        <span className={cn('text-sm font-medium', !isAnnual && 'text-muted-foreground')}>
          {t('sweep.settings.billing.annual')}
          {annualSavingText && (
            <>
              {' '}
              <span className="text-green-600">({annualSavingText})</span>
            </>
          )}
        </span>
      </div>
    </div>
  );
}

/**
 * Columns of the pricing cards on a large screen: one per plan, four at most.
 * Three without Free (listed only to a workspace on it), four with it.
 */
const planGridColumns = (planCount: number) => Math.min(Math.max(planCount, 1), 4);

const PLAN_GRID_CLASSES: Record<number, string> = {
  1: 'md:grid-cols-1',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-2 lg:grid-cols-3',
  4: 'md:grid-cols-2 lg:grid-cols-4',
};

const PLAN_GRID_LINE_MASK = 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)';

// Decorative grid lines + corner plus icons around the pricing cards.
function PlanGridDecorations({ columns }: Readonly<{ columns: number }>) {
  const lines = Array.from({ length: columns - 1 }, (_, index) => planGridLineLeft(index + 1, columns));
  return (
    <>
      {/* Vertical lines around and between packages */}
      <div className="absolute -top-[9px] -bottom-[9px] w-px hidden lg:block -left-2 bg-border/50" style={{ maskImage: PLAN_GRID_LINE_MASK }} />
      {lines.map((left) => (
        <div key={left} className="absolute -top-[9px] -bottom-[9px] w-px hidden lg:block bg-border/50" style={{ left, maskImage: PLAN_GRID_LINE_MASK }} />
      ))}
      <div className="absolute -top-[9px] -bottom-[9px] w-px hidden lg:block -right-2 bg-border/50" style={{ maskImage: PLAN_GRID_LINE_MASK }} />

      {/* Horizontal lines */}
      <div className="absolute -top-[9px] -left-2 -right-2 h-px hidden lg:block bg-border/50" style={{ maskImage: 'linear-gradient(to right, transparent, black 2%, black 98%, transparent)' }} />
      <div className="absolute -bottom-[9px] -left-2 -right-2 h-px hidden lg:block bg-border/50" style={{ maskImage: 'linear-gradient(to right, transparent, black 2%, black 98%, transparent)' }} />

      {/* Corner plus icons */}
      <Plus className="absolute -top-[9px] -left-2 w-3 h-3 text-border hidden lg:block -translate-x-[calc(50%-0.5px)] -translate-y-1/2 z-10" strokeWidth={3.5} />
      <Plus className="absolute -top-[9px] -right-2 w-3 h-3 text-border hidden lg:block translate-x-[calc(50%-0.5px)] -translate-y-1/2 z-10" strokeWidth={3.5} />
      <Plus className="absolute -bottom-[9px] -left-2 w-3 h-3 text-border hidden lg:block -translate-x-[calc(50%-0.5px)] translate-y-[calc(50%-0.5px)] z-10" strokeWidth={3.5} />
      <Plus className="absolute -bottom-[9px] -right-2 w-3 h-3 text-border hidden lg:block translate-x-[calc(50%-0.5px)] translate-y-[calc(50%-0.5px)] z-10" strokeWidth={3.5} />
    </>
  );
}

function PlanCardPrice({
  plan,
  isAnnual,
}: Readonly<{
  plan: Billing.BillingPlan;
  isAnnual: boolean;
}>) {
  const t = useTranslations();
  const { t: i18n } = useI18n();
  let price: ReactNode;
  if (isFreePlan(plan)) {
    price = i18n.settings.billingComparison.planCard.free;
  } else if (hasNoPublicPrice(plan)) {
    price = t('sweep.settings.billing.onRequest');
  } else {
    price = (
      <NumberFlow
        value={isAnnual
          ? Math.round(yearlyPriceOf(plan) / 12) / 100
          : plan.monthlyPrice / 100}
        format={{ style: 'currency', currency: planCurrency(plan), currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0, maximumFractionDigits: 2 }}
        transformTiming={{ duration: 400, easing: 'ease-out' }}
      />
    );
  }
  return (
    <div className="mb-1">
      <div className="flex items-center gap-2">
        <span className="text-3xl font-semibold">{price}</span>
        {!hasNoPublicPrice(plan) && isAnnual && annualSavingPercent(plan) > 0 && (
          <span className="text-xs font-medium text-blue-600 bg-blue-50 border border-blue-200 px-2 py-1 rounded-lg dark:bg-blue-950 dark:text-blue-400 dark:border-blue-800">
            {t('sweep.settings.billing.savePercent', { percent: annualSavingPercent(plan) })}
          </span>
        )}
      </div>
    </div>
  );
}

function PlanCardCta({
  plan,
  isCurrent,
  processing,
  buttonText,
  onSelect,
}: Readonly<{
  plan: Billing.BillingPlan;
  isCurrent: boolean;
  processing: boolean;
  buttonText: string;
  onSelect: (plan: Billing.BillingPlan) => void;
}>) {
  const t = useTranslations();
  if (isContactPlan(plan)) {
    return (
      <EnterpriseContactForm
        trigger={
          <Button
            variant="ghost"
            className="block w-full text-center px-4 py-2.5 rounded-xl text-sm font-medium transition-colors mt-6 bg-card border hover:bg-muted disabled:opacity-50"
            disabled={isCurrent}
          >
            {isCurrent ? t('settings.billing.currentPlan') : t('sweep.settings.billing.contactSales')}
          </Button>
        }
      />
    );
  }
  return (
    <Button
      variant="ghost"
      className={`block w-full text-center px-4 py-2.5 rounded-xl text-sm font-medium transition-colors mt-6 disabled:opacity-50 ${
        plan.highlighted
          ? 'bg-foreground text-background hover:bg-foreground/90'
          : 'bg-card border hover:bg-muted'
      }`}
      disabled={isCurrent || processing || isFreePlan(plan)}
      onClick={() => onSelect(plan)}
    >
      {processing && <Loader2 className="h-4 w-4 mr-2 animate-spin inline" />}
      {buttonText}
    </Button>
  );
}

/** What the price on a plan card is per: a user or the whole workspace, a month. */
function planPeriodText(
  plan: Billing.BillingPlan,
  isAnnual: boolean,
  t: ReturnType<typeof useTranslations>,
  copy: { flatMonth: string; flatMonthBilledAnnually: string },
): string {
  if (plan.flatPrice) return isAnnual ? copy.flatMonthBilledAnnually : copy.flatMonth;
  return t(isAnnual ? 'sweep.settings.billing.perUserMonthBilledAnnually' : 'sweep.settings.billing.perUserMonth');
}

function PlanPricingCard({
  plan,
  isAnnual,
  isCurrent,
  processing,
  buttonText,
  onSelect,
}: Readonly<{
  plan: Billing.BillingPlan;
  isAnnual: boolean;
  isCurrent: boolean;
  processing: boolean;
  buttonText: string;
  onSelect: (plan: Billing.BillingPlan) => void;
}>) {
  const t = useTranslations();
  const { t: i18n } = useI18n();
  const features = planCardFeatures(plan, i18n.settings.billingComparison.planCard, getIntlLocale(getLocale()));
  let priceSubtitle: string;
  // Free has no price and so no billing period: keep the line's height only.
  if (isFreePlan(plan)) priceSubtitle = ' ';
  else if (plan.slug === 'enterprise') priceSubtitle = t('sweep.settings.billing.billedAnnually');
  else if (hasNoPublicPrice(plan)) priceSubtitle = t('sweep.settings.billing.perUserMonth');
  else priceSubtitle = markInclVat(plan, planPeriodText(plan, isAnnual, t, i18n.settings.billing.planPrice), i18n.settings.billing.planPrice);

  return (
    <div
      className={`relative p-[18px] rounded-2xl flex flex-col bg-card ${
        plan.highlighted
          ? 'border border-blue-200 ring-4 ring-blue-50 dark:border-blue-800 dark:ring-blue-950'
          : 'border'
      }`}
    >
      {/* Plan name */}
      <h3 className="text-base font-medium mb-[21px]">{plan.name}</h3>

      <PlanCardPrice plan={plan} isAnnual={isAnnual} />


      {/* Price subtitle */}
      <p className="text-sm text-muted-foreground mb-1">
        {priceSubtitle}
      </p>


      {/* Description */}
      {plan.description && (
        <p className="text-sm font-medium mb-[10px]">{plan.description}</p>
      )}

      {/* Features */}
      <div className="space-y-3 flex-1">
        {features.map((feature) => (
          <div key={feature} className="flex items-start gap-2">
            <div className="w-5 h-5 rounded-sm bg-muted flex items-center justify-center flex-shrink-0">
              <Check className="h-3 w-3 text-muted-foreground" />
            </div>
            <span className="text-sm text-muted-foreground">{feature}</span>
          </div>
        ))}
      </div>

      <PlanCardCta
        plan={plan}
        isCurrent={isCurrent}
        processing={processing}
        buttonText={buttonText}
        onSelect={onSelect}
      />
    </div>
  );
}

function ComparisonPlanColumn({
  plan,
  isLast,
  isAnnual,
  isCurrent,
  processing,
  buttonText,
  onSelect,
}: Readonly<{
  plan: Billing.BillingPlan;
  isLast: boolean;
  isAnnual: boolean;
  isCurrent: boolean;
  processing: boolean;
  buttonText: string;
  onSelect: (plan: Billing.BillingPlan) => void;
}>) {
  const t = useTranslations();
  const { t: i18n } = useI18n();
  const planPrice = i18n.settings.billing.planPrice;
  return (
    <div className={isLast ? 'pl-4 pr-0' : 'px-4'}>
      <div className="flex items-center gap-2">
        <h3 className="text-xl font-semibold">{plan.name}</h3>
        {plan.badge && (
          <span className="px-2 py-0.5 text-xs font-medium bg-blue-100 text-blue-700 rounded-md dark:bg-blue-950 dark:text-blue-400">
            {plan.badge}
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground mt-1">
        {hasNoPublicPrice(plan) && plan.slug === 'enterprise' && (
          <>{t('sweep.settings.billing.customQuoteLine1')}<br />{t('sweep.settings.billing.customQuoteLine2')}</>
        )}
        {hasNoPublicPrice(plan) && plan.slug !== 'enterprise' && (
          <>{t('sweep.settings.billing.onRequestLine1')}<br />{t('sweep.settings.billing.onRequestLine2')}</>
        )}
        {isFreePlan(plan) && i18n.settings.billingComparison.planCard.free}
        {!isFreePlan(plan) && !hasNoPublicPrice(plan) && (
          <>
            {formatPlanPrice(isAnnual ? Math.round(yearlyPriceOf(plan) / 12) : plan.monthlyPrice, planCurrency(plan))} {plan.flatPrice ? planPrice.flatMonthComma : t('sweep.settings.billing.perUserMonthComma')}<br />
            {markInclVat(
              plan,
              isAnnual ? t('sweep.settings.billing.billedAnnuallyLower') : t('sweep.settings.billing.billedMonthlyLower'),
              planPrice,
            )}
          </>
        )}
      </p>
      {isContactPlan(plan) ? (
        <EnterpriseContactForm
          trigger={
            <Button variant="outline" className="mt-4 w-full rounded-lg">
              {t('sweep.settings.billing.talkToSales')}
            </Button>
          }
        />
      ) : (
        <Button
          variant={plan.highlighted ? 'default' : 'outline'}
          className={`mt-4 w-full rounded-lg ${plan.highlighted ? 'bg-foreground hover:bg-foreground/90 text-background' : ''}`}
          disabled={isCurrent || processing || isFreePlan(plan)}
          onClick={() => onSelect(plan)}
        >
          {isCurrent ? t('settings.billing.currentPlan') : buttonText}
        </Button>
      )}
    </div>
  );
}

function PlanComparisonTable({
  plans,
  currentApiPlan,
  isAnnual,
  onToggleAnnual,
  processing,
  onSelect,
}: Readonly<{
  plans: Billing.BillingPlan[];
  currentApiPlan: Billing.BillingPlan | undefined;
  isAnnual: boolean;
  onToggleAnnual: () => void;
  processing: boolean;
  onSelect: (plan: Billing.BillingPlan) => void;
}>) {
  const t = useTranslations();
  const { t: i18n } = useI18n();
  const annualSavingText = annualSavingLabel(plans, t, i18n.settings.billingComparison.planCard.saveUpTo);
  return (
    <div className="hidden md:block mt-52">
      {/* Sticky Table Header */}
      <div className="sticky top-0 z-40 bg-background pt-8 pb-8 border-b">
        <div className="grid gap-0" style={{ gridTemplateColumns: `1fr repeat(${plans.length}, 1fr)` }}>
          {/* Billing toggle */}
          <div className="flex flex-col justify-end">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-muted-foreground">{t('sweep.settings.billing.annual')}</span>
              {annualSavingText && (
                <span className="text-sm font-medium text-green-600">({annualSavingText})</span>
              )}
              <Button
                variant="ghost"
                onClick={onToggleAnnual}
                className={`relative w-8 h-5 rounded-full transition-colors p-0 ${
                  isAnnual ? 'bg-foreground' : 'bg-muted-foreground/20'
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-3 h-3 bg-background rounded-full transition-transform ${
                    isAnnual ? 'translate-x-3' : 'translate-x-0'
                  }`}
                />
              </Button>
            </div>
          </div>

          {/* Plan columns */}
          {plans.map((plan, index) => (
            <ComparisonPlanColumn
              key={plan.id}
              plan={plan}
              isLast={index === plans.length - 1}
              isAnnual={isAnnual}
              isCurrent={isPlanCurrent(currentApiPlan, plan)}
              processing={processing}
              buttonText={getPlanButtonText(t, currentApiPlan, plan)}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>

      <PlanComparisonSections plans={plans} />
    </div>
  );
}

function PlansView({
  plans,
  subscription,
  planLimits,
  selectedPlan,
  onCloseCheckout,
  onConfirmCheckout,
  onEditBillingDetails,
  processing,
  error,
  downgradeBlockers,
  isAnnual,
  onToggleAnnual,
  onSelectPlan,
}: Readonly<{
  plans: Billing.BillingPlan[];
  subscription: Billing.Subscription | null;
  planLimits: PlanLimitsInfo;
  selectedPlan: Billing.BillingPlan | null;
  onCloseCheckout: () => void;
  onConfirmCheckout: (plan: Billing.BillingPlan, seats: number, billingCycle: 'monthly' | 'annually') => void;
  onEditBillingDetails: () => void;
  processing: boolean;
  error: string | null;
  downgradeBlockers: string[];
  isAnnual: boolean;
  onToggleAnnual: () => void;
  onSelectPlan: (plan: Billing.BillingPlan) => void;
}>) {
  const t = useTranslations();
  const { t: i18n } = useI18n();
  const currentApiPlan = plans.find(p => p.id === subscription?.planId);
  const minSeats = Math.max(1, planLimits?.currentUsage.memberCount || 1);
  const annualSavingText = annualSavingLabel(plans, t, i18n.settings.billingComparison.planCard.saveUpTo);
  const gridColumns = planGridColumns(plans.length);

  return (
    <div className="max-w-5xl mx-auto overflow-visible space-y-8">
      {/* Checkout Dialog */}
      <CheckoutDialog
        selectedPlan={selectedPlan}
        onClose={onCloseCheckout}
        minSeats={minSeats}
        onConfirmCheckout={onConfirmCheckout}
        onEditBillingDetails={onEditBillingDetails}
        processing={processing}
      />

      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('sweep.settings.billing.plansTitle')}</h1>
        <p className="text-muted-foreground">{t('sweep.settings.billing.plansDescription')}</p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Downgrade Blockers */}
      {downgradeBlockers.length > 0 && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            <div className="space-y-2">
              <p className="font-medium">{t('sweep.settings.billing.downgradeBlockersTitle')}</p>
              <ul className="list-disc list-inside space-y-1">
                {downgradeBlockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Pricing Header Bar */}
      <PlansHeaderBar plans={plans} isAnnual={isAnnual} onToggleAnnual={onToggleAnnual} annualSavingText={annualSavingText} />
      {billingProvider() === 'mollie' && (
        <p className="text-xs text-muted-foreground -mt-4">{plansVatNote(plans, i18n.settings.billing)}</p>
      )}

      {/* Pricing Cards with decorative lines */}
      <div className="relative overflow-visible">
        <PlanGridDecorations columns={gridColumns} />

        <div className={cn('grid grid-cols-1 gap-4', PLAN_GRID_CLASSES[gridColumns])}>
          {plans.map((plan) => (
            <PlanPricingCard
              key={plan.id}
              plan={plan}
              isAnnual={isAnnual}
              isCurrent={isPlanCurrent(currentApiPlan, plan)}
              processing={processing}
              buttonText={getPlanButtonText(t, currentApiPlan, plan)}
              onSelect={onSelectPlan}
            />
          ))}
        </div>
      </div>

      {/* Pricing Comparison Table - hidden on mobile */}
      {plans.length > 0 && (
        <PlanComparisonTable
          plans={plans}
          currentApiPlan={currentApiPlan}
          isAnnual={isAnnual}
          onToggleAnnual={onToggleAnnual}
          processing={processing}
          onSelect={onSelectPlan}
        />
      )}
    </div>
  );
}

function InvoicesListView({
  invoices,
  onBack,
  onViewInvoice,
}: Readonly<{
  invoices: InvoiceInfo[];
  onBack: () => void;
  onViewInvoice: (invoice: InvoiceInfo) => void;
}>) {
  const t = useTranslations();
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          {t('sweep.settings.billing.back')}
        </Button>
      </div>

      <div>
        <h3 className="text-lg font-semibold">{t('sweep.settings.billing.invoicesTitle')}</h3>
        <p className="text-sm text-muted-foreground mt-1">
          {t('sweep.settings.billing.invoicesSubtitle')}
        </p>
      </div>

      <Card>
        <CardContent className="p-0">
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              {t('settings.billing.noInvoices')}
            </p>
          ) : (
            <div className="divide-y">
              {invoices.map((invoice) => (
                <button
                  type="button"
                  key={invoice.id}
                  className="flex w-full text-left items-center justify-between p-4 hover:bg-muted/50 transition-colors cursor-pointer"
                  onClick={() => onViewInvoice(invoice)}
                >
                  <span className="flex items-center gap-4">
                    <span className="block rounded-full bg-primary/10 p-2">
                      <FileText className="h-4 w-4 text-primary" />
                    </span>
                    <span className="block">
                      <span className="block text-sm font-medium">{invoice.id}</span>
                      <span className="block text-xs tabular-nums">
                        {formatDate(invoice.periodStart)} - {formatDate(invoice.periodEnd)}
                      </span>
                    </span>
                  </span>
                  <span className="flex items-center gap-4">
                    <span className="block text-right">
                      <span className="block text-sm font-semibold">{formatCurrency(invoice.amount)}</span>
                      <span className="block mt-1"><InvoiceStatusBadge status={invoice.status} /></span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function InvoiceDetailView({
  invoice,
  onBack,
}: Readonly<{
  invoice: InvoiceInfo;
  onBack: () => void;
}>) {
  const t = useTranslations();
  const onInvoiceLinkClick = useInvoiceLinkClick();
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          {t('sweep.settings.billing.backToInvoices')}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between">
            <div>
              <CardTitle>{invoice.id}</CardTitle>
              <CardDescription className="mt-2 text-foreground tabular-nums">
                {formatDate(invoice.periodStart)} - {formatDate(invoice.periodEnd)}
              </CardDescription>
            </div>
            <InvoiceStatusBadge status={invoice.status} />
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            {invoice.subtotalAmount > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{t('sweep.settings.billing.subtotal')}</span>
                <span className="font-medium">{formatCurrency(invoice.subtotalAmount)}</span>
              </div>
            )}
            {invoice.taxAmount > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  {t('sweep.settings.billing.tax')}
                  {invoice.customerCountry && (
                    <span className="ml-1">({invoice.customerCountry})</span>
                  )}
                </span>
                <span className="font-medium">{formatCurrency(invoice.taxAmount)}</span>
              </div>
            )}
            {invoice.customerTaxExempt === 'reverse' && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{t('sweep.settings.billing.tax')}</span>
                <span className="text-muted-foreground text-xs">{t('sweep.settings.billing.reverseCharge')}</span>
              </div>
            )}
            <Separator />
            <div className="flex justify-between text-base">
              <span className="font-semibold">{t('settings.billing.total')}</span>
              <span className="font-bold">{formatCurrency(invoice.amount)}</span>
            </div>
          </div>

          {invoice.pdfUrl && (
            <Button variant="outline" className="w-full" asChild>
              <a
                href={invoice.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => onInvoiceLinkClick(e, invoice.pdfUrl ?? '')}
              >
                <Download className="h-4 w-4 mr-2" />
                {t('sweep.settings.billing.downloadInvoice')}
              </a>
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** When the trial ends: an ISO string from the API, a Date once parsed, or none. */
type TrialEndsAt = string | Date | null;

function PlanStatusBadge({
  subscription,
  isTrialing,
}: Readonly<{
  subscription: Billing.Subscription | null;
  isTrialing: boolean;
}>) {
  const t = useTranslations();
  if (isTrialing) {
    return <Badge variant="secondary" className="rounded-sm">{t('sweep.settings.billing.freeTrial')}</Badge>;
  }
  if (!subscription || subscription.pricePerCycle <= 0) return null;
  return (
    <Badge variant={subscription.status === Billing.SubscriptionStatus.Active ? "default" : "secondary"} className="rounded-sm">
      {subscription.status === Billing.SubscriptionStatus.Active ? t('sweep.settings.billing.activeBadge') : subscription.status}
    </Badge>
  );
}

function PlanSubtitle({
  subscription,
  isTrialing,
  trialEndsAt,
}: Readonly<{
  subscription: Billing.Subscription | null;
  isTrialing: boolean;
  trialEndsAt: TrialEndsAt;
}>) {
  const t = useTranslations();
  const { t: i18n } = useI18n();
  if (isTrialing) {
    return trialEndsAt
      ? <>{t('sweep.settings.billing.trialEndsOn', { date: formatDate(trialEndsAt) })}</>
      : t('sweep.settings.billing.onFreeTrialNoEndDate');
  }
  if (!subscription) {
    // The permanent free plan has been retired — a workspace with
    // no subscription record yet is pre-trial, not "free forever".
    return t('sweep.settings.billing.choosePlanToStart');
  }
  if (subscription.pricePerCycle === 0) {
    // Legacy workspaces may still carry a $0 subscription from
    // before the free plan was retired from `GET /billing/plans`.
    return t('sweep.settings.billing.noActivePlan');
  }
  return (
    <>
      {formatCurrency(subscription.pricePerCycle)}/{subscription.cycle === Billing.BillingCycle.Monthly ? t('sweep.settings.billing.month') : t('sweep.settings.billing.year')}
      {subscription.priceIncludesVat && <> {i18n.settings.billing.planPrice.inclVat}</>}
      {subscription.currentPeriodEnd && (
        <span> &bull; {t('settings.billing.renews', { date: formatDate(subscription.currentPeriodEnd) })}</span>
      )}
    </>
  );
}

/** "Pro 2" → "Pro": drops a trailing tier number and the space before it. */
function stripPlanTier(name: string | undefined): string | undefined {
  if (!name) return name;
  let end = name.length;
  while (end > 0 && name[end - 1] >= '0' && name[end - 1] <= '9') end--;
  return end === name.length ? name : name.slice(0, end).trimEnd();
}

function CurrentPlanHeader({
  subscription,
  isTrialing,
  trialEndsAt,
  onChangePlan,
  onUpgrade,
}: Readonly<{
  subscription: Billing.Subscription | null;
  isTrialing: boolean;
  trialEndsAt: TrialEndsAt;
  onChangePlan: () => void;
  onUpgrade: () => void;
}>) {
  const t = useTranslations();
  return (
    <div className="p-6 border-b">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold">{stripPlanTier(subscription?.planName) || subscription?.planName}</h2>
            <PlanStatusBadge subscription={subscription} isTrialing={isTrialing} />
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            <PlanSubtitle subscription={subscription} isTrialing={isTrialing} trialEndsAt={trialEndsAt} />
          </p>
        </div>
        <div className="flex items-center gap-2">
          {subscription && subscription.pricePerCycle > 0 ? (
            <Button variant="outline" size="sm" onClick={onChangePlan}>
              {t('settings.billing.changePlan')}
            </Button>
          ) : (
            <Button size="sm" onClick={onUpgrade}>
              {t('sweep.settings.billing.upgrade')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function TeamMembersSection({
  subscription,
  planLimits,
  onOpenManageSeats,
}: Readonly<{
  subscription: Billing.Subscription | null;
  planLimits: PlanLimitsInfo;
  onOpenManageSeats: () => void;
}>) {
  const t = useTranslations();
  return (
    <div className="rounded-lg border">
      <div className="p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="rounded-full bg-primary/10 p-3">
              <Users className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h3 className="font-semibold">{t('sweep.settings.billing.teamMembers')}</h3>
              <p className="text-sm text-muted-foreground">
                {planLimits ? (
                  <>
                    {t('sweep.settings.billing.memberCount', { count: planLimits.currentUsage.memberCount })}
                    {planLimits.maxMembers && (
                      <span> {t('sweep.settings.billing.ofMaxAllowed', { max: planLimits.maxMembers })}</span>
                    )}
                  </>
                ) : (
                  t('sweep.settings.billing.manageYourTeam')
                )}
              </p>
            </div>
          </div>
          {subscription && subscription.pricePerCycle > 0 && !subscription.flatPrice && (
            <Button variant="outline" size="sm" onClick={onOpenManageSeats}>
              {t('sweep.settings.billing.manageSeatsButton')}
            </Button>
          )}
        </div>

        {/* Members progress bar */}
        {planLimits?.maxMembers && (
          <div className="mt-4 space-y-2">
            <div className="h-2 bg-muted rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  planLimits.currentUsage.memberCount >= (planLimits.maxMembers || 999) ? 'bg-amber-500' : 'bg-primary'
                }`}
                style={{
                  width: `${Math.min(100, (planLimits.currentUsage.memberCount / (planLimits.maxMembers || planLimits.currentUsage.memberCount)) * 100)}%`
                }}
              />
            </div>
            {planLimits.currentUsage.memberCount >= planLimits.maxMembers && (
              <p className="text-xs text-amber-600">
                {t('sweep.settings.billing.memberLimitReached')}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function RecentInvoicesSection({
  invoices,
  onViewAll,
  onViewInvoice,
}: Readonly<{
  invoices: InvoiceInfo[];
  onViewAll: () => void;
  onViewInvoice: (invoice: InvoiceInfo) => void;
}>) {
  const t = useTranslations();
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold">{t('sweep.settings.billing.invoicesTitle')}</h3>
        <Button variant="ghost" size="sm" onClick={onViewAll}>
          {t('sweep.settings.billing.viewAll')}
        </Button>
      </div>
      <div className="rounded-lg border divide-y">
        {invoices.slice(0, 5).map((invoice) => (
          <button
            type="button"
            key={invoice.id}
            className="flex w-full text-left items-center justify-between p-4 hover:bg-muted/50 transition-colors cursor-pointer"
            onClick={() => onViewInvoice(invoice)}
          >
            <span className="flex items-center gap-3">
              <FileText className="h-4 w-4 text-muted-foreground" />
              <span className="block">
                <span className="block text-sm font-medium">{invoice.id}</span>
                <span className="block text-xs tabular-nums">
                  {formatDate(invoice.periodStart)}
                </span>
              </span>
            </span>
            <span className="flex items-center gap-4">
              <span className="text-sm font-medium">{formatCurrency(invoice.amount)}</span>
              <InvoiceStatusBadge status={invoice.status} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function InvoiceHistorySection({ invoices }: Readonly<{ invoices: InvoiceInfo[] }>) {
  const onInvoiceLinkClick = useInvoiceLinkClick();
  const t = useTranslations();
  return (
    <div>
      <div className="mb-4">
        <h3 className="text-lg font-semibold">{t('settings.billing.history')}</h3>
        <p className="text-sm text-muted-foreground">{t('settings.billing.historyDescription')}</p>
      </div>
      <div className="rounded-lg border">
        {/* Table Header */}
        <div className="grid grid-cols-[1fr_1fr_1fr_auto_auto] gap-4 px-4 py-3 border-b bg-muted/30 text-sm text-muted-foreground">
          <div>{t('settings.billing.reference')}</div>
          <div>{t('settings.billing.total')}</div>
          <div>{t('settings.billing.date')}</div>
          <div></div>
          <div></div>
        </div>
        {/* Table Rows */}
        <div className="divide-y">
          {invoices.map((invoice) => (
            <div
              key={invoice.id}
              className="grid grid-cols-[1fr_1fr_1fr_auto_auto] gap-4 px-4 py-3 items-center text-sm hover:bg-muted/50 transition-colors"
            >
              <div className="font-medium">{invoice.id}</div>
              <div>
                {formatCurrency(invoice.amount)}
                {invoice.taxAmount > 0 && (
                  <span className="text-xs text-muted-foreground ml-1">
                    {t('sweep.settings.billing.inclTax', { amount: formatCurrency(invoice.taxAmount) })}
                  </span>
                )}
              </div>
              <div className="tabular-nums">{invoice.periodStart ? formatLocalized(new Date(invoice.periodStart), 'do MMM yyyy') : '—'}</div>
              <div>
                <InvoiceStatusBadge status={invoice.status} />
              </div>
              <div>
                {invoice.pdfUrl && (
                  <a
                    href={invoice.pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => onInvoiceLinkClick(e, invoice.pdfUrl ?? '')}
                    className="text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Download className="h-4 w-4" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function BillingOverview({
  subscription,
  plans,
  planLimits,
  invoices,
  error,
  isTrialing,
  trialEndsAt,
  manageSeatsOpen,
  onManageSeatsOpenChange,
  manageSeatCount,
  onManageSeatCountChange,
  processing,
  onConfirmUpdateSeats,
  onChangePlan,
  onUpgrade,
  onOpenManageSeats,
  onViewAllInvoices,
  onViewInvoice,
}: Readonly<{
  subscription: Billing.Subscription | null;
  plans: Billing.BillingPlan[];
  planLimits: PlanLimitsInfo;
  invoices: InvoiceInfo[];
  error: string | null;
  isTrialing: boolean;
  trialEndsAt: TrialEndsAt;
  manageSeatsOpen: boolean;
  onManageSeatsOpenChange: (open: boolean) => void;
  manageSeatCount: number;
  onManageSeatCountChange: (count: number) => void;
  processing: boolean;
  onConfirmUpdateSeats: () => void;
  onChangePlan: () => void;
  onUpgrade: () => void;
  onOpenManageSeats: () => void;
  onViewAllInvoices: () => void;
  onViewInvoice: (invoice: InvoiceInfo) => void;
}>) {
  const t = useTranslations();
  const currentPlanForSeats = plans.find(p => p.id === subscription?.planId);
  const manageSeatsMin = Math.max(1, planLimits?.currentUsage.memberCount || 1);
  const manageSeatsMax = currentPlanForSeats?.maxMembers || undefined;
  // A seat change is billed at the price of the existing Stripe subscription,
  // which keeps the currency it was bought in even after the workspace's
  // billing country (and so the plan offer) changes. The plan offer is only
  // the fallback while that loads or when there is no subscription.
  const { data: subscriptionSeatPrice } = useSeatPrice(manageSeatsOpen && !!subscription);
  let perSeatPrice: number | null = null;
  let seatCurrency = currentPlanForSeats ? planCurrency(currentPlanForSeats) : 'USD';
  let seatInterval: 'month' | 'year' = subscription?.cycle === Billing.BillingCycle.Yearly ? 'year' : 'month';
  if (subscriptionSeatPrice) {
    perSeatPrice = subscriptionSeatPrice.amount;
    seatCurrency = subscriptionSeatPrice.currency;
    seatInterval = subscriptionSeatPrice.interval;
  } else if (currentPlanForSeats) {
    perSeatPrice = seatInterval === 'year'
      ? yearlyPriceOf(currentPlanForSeats)
      : currentPlanForSeats.monthlyPrice;
  }

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      {/* Manage Seats Dialog */}
      <ManageSeatsDialog
        open={manageSeatsOpen}
        onOpenChange={onManageSeatsOpenChange}
        subscription={subscription && isTrialing && trialEndsAt ? { ...subscription, trialEndsAt: new Date(trialEndsAt).toISOString() } : subscription}
        planLimits={planLimits}
        seatCount={manageSeatCount}
        onSeatCountChange={onManageSeatCountChange}
        min={manageSeatsMin}
        max={manageSeatsMax}
        perSeatPrice={perSeatPrice}
        currency={seatCurrency}
        interval={seatInterval}
        processing={processing}
        onConfirm={onConfirmUpdateSeats}
      />

      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('sweep.settings.billing.plansTitle')}</h1>
        <p className="text-muted-foreground">{t('sweep.settings.billing.overviewDescription')}</p>
      </div>

      {/* Error Alert */}
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Current Plan Section */}
      <div className="rounded-lg border">
        <CurrentPlanHeader
          subscription={subscription}
          isTrialing={isTrialing}
          trialEndsAt={trialEndsAt}
          onChangePlan={onChangePlan}
          onUpgrade={onUpgrade}
        />

        {/* Team Members Section */}
        <TeamMembersSection
          subscription={subscription}
          planLimits={planLimits}
          onOpenManageSeats={onOpenManageSeats}
        />
      </div>

      {/* Invoices Section */}
      {invoices.length > 0 && (
        <RecentInvoicesSection invoices={invoices} onViewAll={onViewAllInvoices} onViewInvoice={onViewInvoice} />
      )}

      {/* History Section */}
      {invoices.length > 0 && <InvoiceHistorySection invoices={invoices} />}
    </div>
  );
}

/** "In your region, WeldSuite is available through {partner}": shown above the plans. */
function PartnerAvailabilityNotice({ partner }: Readonly<{ partner: PartnerPublicInfo }>) {
  const t = useTranslations();
  return (
    <div className="mb-6 flex items-start gap-3 rounded-xl border bg-muted/30 p-4">
      <PartnerLogo partner={partner} />
      <div className="min-w-0 space-y-2">
        <p className="text-sm font-medium">{t('partner.territory.plansNotice', { partner: partner.name })}</p>
        <PartnerContactLinks partner={partner} />
      </div>
    </div>
  );
}

export function BillingSettingsSection() {
  const t = useTranslations();
  const { getClient } = useAppApiClient();
  const [viewMode, setViewMode] = useState<ViewMode>('plans');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<Billing.Subscription | null>(null);
  const [plans, setPlans] = useState<Billing.BillingPlan[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceInfo | null>(null);
  const [processing, setProcessing] = useState(false);
  const [downgradeBlockers, setDowngradeBlockers] = useState<string[]>([]);
  const [isAnnual, setIsAnnual] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<Billing.BillingPlan | null>(null);
  const [manageSeatsOpen, setManageSeatsOpen] = useState(false);
  const [manageSeatCount, setManageSeatCount] = useState(1);
  const [invoiceLimit, setInvoiceLimit] = useState(10);
  // A partner serves the caller's country: it sells WeldSuite there, not us.
  const [partnerManaged, setPartnerManaged] = useState<PartnerPublicInfo | null>(null);
  const [territory, setTerritory] = useState<PartnerTerritoryErrorDetails | null>(null);
  const { t: i18n, format: fillText } = useI18n();
  // Mollie asks for complete billing details before a checkout: the dialog opens and the checkout is retried once they are saved.
  const detailsGate = useBillingDetailsGate(i18n.settings.billing.mollie.billingDetailsRequired);
  // The VAT number in the checkout summary opens the same dialog; saving it changes the VAT shown.
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);
  const refreshVat = useRefreshBillingVat();
  const { data: settingsData } = useWorkspaceSettings();
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
    [settingsData],
  );

  // React Query hooks
  const { data: limitsData } = usePlanLimits();
  const { data: invoicesData } = useInvoices(invoiceLimit);
  const changePlanMutation = useChangePlan();
  const updateSeatsMutation = useUpdateSeats();

  const planLimits = (limitsData?.data as Billing.PlanLimits | null) ?? null;
  const invoices = (invoicesData?.data as InvoiceInfo[]) ?? [];

  useEffect(() => {
    void loadData();
    // Mount-only load; `loadData` is redefined every render and re-running
    // it on every dependency change would refetch the whole plans/subscription
    // payload in a loop instead of once on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadData = async () => {
    setLoading(true);

    try {
      const client = await getClient();
      // app-api GET /api/billing/plans-page — `{ data }` envelope; failures throw.
      const plansResult = await client.get<{
        data?: {
          plans: Billing.BillingPlan[];
          subscription: Billing.Subscription | null;
          partnerManaged?: PartnerPublicInfo | null;
        };
      }>('/billing/plans-page');
      if (plansResult.data) {
        setPlans(plansToShow(plansResult.data.plans, plansResult.data.subscription?.planId));
        setSubscription(plansResult.data.subscription);
        setPartnerManaged(plansResult.data.partnerManaged ?? null);
        setError(null);

        // Plan limits and invoices are now loaded via React Query hooks

        // Always show plans view
        setViewMode('plans');
      } else {
        // On error, show plans view
        setViewMode('plans');
        void loadPlans();
      }
    } catch {
      setViewMode('plans');
      void loadPlans();
    }

    setLoading(false);
  };

  const loadPlans = async () => {
    try {
      const client = await getClient();
      // app-api GET /api/billing/plans-page — `{ data }` envelope.
      const plansResult = await client.get<{
        data?: { plans: Billing.BillingPlan[]; subscription: Billing.Subscription | null };
      }>('/billing/plans-page');

      if (plansResult.data) {
        setPlans(plansToShow(plansResult.data.plans, (plansResult.data.subscription ?? subscription)?.planId));
        if (plansResult.data.subscription) {
          setSubscription(plansResult.data.subscription);
        }
      }
    } catch (err) {
      console.error('Error loading plans:', err);
    }
    // Plan limits loaded via React Query hook
    setDowngradeBlockers([]);
  };

  const handleUpgrade = () => {
    setViewMode('plans');
    void loadPlans();
  };

  const handleChangePlan = () => {
    setViewMode('plans');
    void loadPlans();
  };

  const handleSelectPlan = (plan: Billing.BillingPlan) => {
    // Enterprise requires contact
    if (plan.requiresContact) {
      window.open('mailto:sales@weldsuite.eu?subject=Enterprise%20Plan%20Inquiry', '_blank');
      return;
    }

    // Free is never a checkout target (see isFreePlan)
    if (isFreePlan(plan)) return;

    // Other free plans — proceed directly without seat selection
    if (plan.monthlyPrice === 0 && !plan.priceOnRequest) {
      void handleConfirmCheckout(plan, 1);
      return;
    }

    // Paid plans — open checkout dialog
    setSelectedPlan(plan);
  };

  // Validate a downgrade / seat limit before checkout. Returns true when the
  // checkout must stop (blockers or a validation failure were surfaced).
  const { confirmLockedApps, planChangeBlockers, lockedAppsDialog } = useLockedAppsConfirm();
  const isCheckoutBlocked = async (plan: Billing.BillingPlan): Promise<boolean> => {
    // Asked for every change, not only downgrades: Free has every app, so even
    // an upgrade from it can lock installed ones.
    const client = await getClient();
    // app-api POST /api/billing/validate-downgrade — `{ data }` envelope.
    const validationResult = await client.post<{
      data?: Billing.DowngradeValidationResult;
    }>(`/billing/validate-downgrade`, { planId: plan.id });
    if (validationResult.data?.canDowngrade) {
      if (await confirmLockedApps(plan.name, validationResult.data.lockedApps)) return false;
      // Back to the checkout dialog, which is still open.
      setProcessing(false);
      return true;
    }

    if (validationResult.data) {
      setDowngradeBlockers(planChangeBlockers(plan.name, validationResult.data));
    } else {
      setError(t('sweep.settings.billing.errors.validateDowngradeFailed'));
    }
    setProcessing(false);
    setSelectedPlan(null);
    return true;
  };

  const handleConfirmCheckout = async (plan: Billing.BillingPlan, seats: number, billingCycle: 'monthly' | 'annually' = 'annually') => {
    setProcessing(true);
    setError(null);
    setDowngradeBlockers([]);

    // Create Stripe Checkout session via billing worker. The downgrade check
    // sits inside the try so a failed validation request clears the spinner
    // and shows an error instead of leaving the dialog stuck.
    try {
      if (await isCheckoutBlocked(plan)) return;

      const result = await changePlanMutation.mutateAsync({
        planId: plan.id,
        seats: seats,
        cycle: billingCycle === 'annually' ? 'yearly' : 'monthly',
      });
      if (await followCheckoutResult(plan, result)) return;
    } catch (err) {
      handleCheckoutError(err, plan, seats, billingCycle);
    }
    setProcessing(false);
    setSelectedPlan(null);
  };

  // A checkout's answer: redirect to pay, or confirm the change. True when the page navigates away.
  const followCheckoutResult = async (
    plan: Billing.BillingPlan,
    result: Awaited<ReturnType<typeof changePlanMutation.mutateAsync>>,
  ): Promise<boolean> => {
    // The hosted checkout (Stripe Checkout, or Mollie's), or the difference a
    // running Mollie subscription has to pay first.
    const redirect = result.url ?? (result.paymentRequired ? result.paymentUrl : undefined);
    if (redirect) {
      window.location.href = redirect;
      return true;
    }
    if (!result.success) {
      setError(t('sweep.settings.billing.errors.changePlanFailed'));
      return false;
    }
    // Mollie: a change that waits for the period end has not happened yet.
    toast.success(
      result.scheduled && result.effectiveAt
        ? fillText(i18n.settings.billing.mollie.planScheduled, { date: formatLocalized(new Date(result.effectiveAt), 'do MMM yyyy') })
        : t('sweep.settings.billing.toasts.planChanged', { name: plan.name }),
    );
    await loadData();
    setError(null);
    return false;
  };

  // A refused checkout: billing details first (Mollie's 400
  // BILLING_DETAILS_REQUIRED, retried once the dialog saves), a partner's
  // territory (409 PARTNER_TERRITORY: no checkout was created), or the error.
  const handleCheckoutError = (
    err: unknown,
    plan: Billing.BillingPlan,
    seats: number,
    billingCycle: 'monthly' | 'annually',
  ): void => {
    if (detailsGate.intercept(err, () => void handleConfirmCheckout(plan, seats, billingCycle))) return;
    const territoryDetails = territoryErrorDetails(err);
    if (territoryDetails) {
      setTerritory(territoryDetails);
    } else {
      setError(err instanceof Error ? err.message : t('sweep.settings.billing.errors.changePlanFailed'));
    }
  };

  const handleOpenManageSeats = () => {
    setManageSeatCount(subscription?.purchasedSeats || planLimits?.currentUsage.memberCount || 1);
    setManageSeatsOpen(true);
  };

  const handleConfirmUpdateSeats = async () => {
    setProcessing(true);
    setError(null);

    try {
      const result = await updateSeatsMutation.mutateAsync({ seats: manageSeatCount });
      if (result.success && result.paymentUrl) {
        // Redirect to Stripe hosted invoice page for payment
        window.location.href = result.paymentUrl;
        return;
      } else if (result.success && result.effectiveAt) {
        // Mollie: a decrease waits for the period end, so do not claim it changed now
        toast.success(
          fillText(i18n.settings.billing.mollie.seatsScheduled, { date: formatLocalized(new Date(result.effectiveAt), 'do MMM yyyy') }),
        );
        setManageSeatsOpen(false);
        await loadData();
      } else if (result.success) {
        toast.success(t('sweep.settings.billing.toasts.seatsUpdated', { count: manageSeatCount }));
        setManageSeatsOpen(false);
        await loadData();
      } else {
        setError(t('sweep.settings.billing.errors.updateSeatsFailed'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('sweep.settings.billing.errors.updateSeatsFailed'));
    }
    setProcessing(false);
  };

  const handleViewAllInvoices = () => {
    setViewMode('invoices');
    setInvoiceLimit(50);
  };

  const handleViewInvoice = (invoice: InvoiceInfo) => {
    setSelectedInvoice(invoice);
    setViewMode('invoice-detail');
  };

  const handleBackToOverview = () => {
    setViewMode('overview');
    setSelectedInvoice(null);
  };

  // The plans-page subscription reports the raw Stripe status; during a trial
  // it is 'trialing' and currentPeriodEnd marks the trial end date.
  const isTrialing = String(subscription?.status ?? '').toLowerCase() === 'trialing';
  const { data: liveSubscription } = useSubscription();
  // `GET /billing/subscription` carries the exact end of the trial; the plans page only its period end.
  const trialEndsAt = liveSubscription?.trialEndsAt ?? subscription?.currentPeriodEnd ?? null;


  if (loading) {
    return <SettingsPlansSkeleton />;
  }

  if (error && !subscription && viewMode !== 'plans') {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  if (viewMode === 'plans') {
    return (
      <>
        {partnerManaged && <PartnerAvailabilityNotice partner={partnerManaged} />}
        <PlansView
          plans={plans}
          subscription={subscription}
          planLimits={planLimits}
          selectedPlan={selectedPlan}
          onCloseCheckout={() => setSelectedPlan(null)}
          onConfirmCheckout={handleConfirmCheckout}
          onEditBillingDetails={() => setEditDetailsOpen(true)}
          processing={processing}
          error={error}
          downgradeBlockers={downgradeBlockers}
          isAnnual={isAnnual}
          onToggleAnnual={() => setIsAnnual(!isAnnual)}
          onSelectPlan={handleSelectPlan}
        />
        {lockedAppsDialog}
        <TerritoryDialog
          open={territory !== null}
          onOpenChange={(open) => !open && setTerritory(null)}
          details={territory}
        />
        <BillingDetailsDialog
          {...detailsGate.dialogProps}
          onSaved={() => {
            refreshVat();
            detailsGate.dialogProps.onSaved();
          }}
          details={billingDetails}
        />
        <BillingDetailsDialog
          open={editDetailsOpen}
          onOpenChange={setEditDetailsOpen}
          onSaved={refreshVat}
          details={billingDetails}
        />
      </>
    );
  }

  if (viewMode === 'invoices') {
    return (
      <InvoicesListView
        invoices={invoices}
        onBack={handleBackToOverview}
        onViewInvoice={handleViewInvoice}
      />
    );
  }

  if (viewMode === 'invoice-detail' && selectedInvoice) {
    return <InvoiceDetailView invoice={selectedInvoice} onBack={() => setViewMode('invoices')} />;
  }

  return (
    <BillingOverview
      subscription={subscription}
      plans={plans}
      planLimits={planLimits}
      invoices={invoices}
      error={error}
      isTrialing={isTrialing}
      trialEndsAt={trialEndsAt}
      manageSeatsOpen={manageSeatsOpen}
      onManageSeatsOpenChange={setManageSeatsOpen}
      manageSeatCount={manageSeatCount}
      onManageSeatCountChange={setManageSeatCount}
      processing={processing}
      onConfirmUpdateSeats={handleConfirmUpdateSeats}
      onChangePlan={handleChangePlan}
      onUpgrade={handleUpgrade}
      onOpenManageSeats={handleOpenManageSeats}
      onViewAllInvoices={handleViewAllInvoices}
      onViewInvoice={handleViewInvoice}
    />
  );
}
