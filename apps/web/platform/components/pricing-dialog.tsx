
import * as React from 'react';
import { useState, useEffect, useMemo } from 'react';
import { Check, Loader2, AlertCircle, Minus, Plus, ChevronLeft, Info, X } from 'lucide-react';
import NumberFlow from '@number-flow/react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { track } from '@/lib/analytics';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Alert, AlertDescription } from '@weldsuite/ui/components/alert';
import { Badge } from '@weldsuite/ui/components/badge';
import { Label } from '@weldsuite/ui/components/label';
import { Separator } from '@weldsuite/ui/components/separator';
import { ScrollArea } from '@weldsuite/ui/components/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@weldsuite/ui/components/tooltip';
import { cn } from '@/lib/utils';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { Billing } from '@/lib/api/types/apps/billing.types';
import { useChangePlan, usePlanLimits, useSubscription } from '@/hooks/queries/use-billing-queries';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import type { BillingCheckoutResult } from '@/lib/api/domains/billing';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { territoryErrorDetails } from '@/lib/partner/api-errors';
import type { PartnerTerritoryErrorDetails } from '@weldsuite/app-api-client/schemas/partners';
import { TerritoryDialog } from '@/components/partner/territory-screen';
import { BillingDetailsDialog } from '@/app/settings/billing/billing-details-dialog';
import {
  billingDetailsFromSettings,
  type WorkspaceBillingSettings,
} from '@/app/settings/billing/billing-details';
import { EnterpriseContactForm } from '@/components/billing/enterprise-contact-form';
import { ManagedPricingDialog } from '@/components/partner/managed-pricing-dialog';
import { useManagedBilling } from '@/hooks/queries/use-partner-queries';
import { useI18n } from '@/lib/i18n/provider';
import { getLocale } from '@/lib/i18n';
import { formatLocalized, getIntlLocale } from '@/lib/i18n/date-locale';
import { ConsumerOrderTerms, useOrderButtonText } from '@/components/billing/consumer-order';
import { useLockedAppsConfirm } from '@/components/billing/use-locked-apps-confirm';
import { offeredPlans, planCardFeatures } from '@/components/settings/plan-features';
import { billedSeats, hasRunningPlan, markInclVat, planPeopleText } from '@/components/settings/plan-pricing';

interface PricingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPlanChanged?: () => void;
  excludePlans?: string[];
  highlightPlan?: string;
  featureHighlight?: {
    feature: string;
    description: string;
    plan: string;
  };
}

// Format a price in cents in the plan currency (the caller's country currency
// when the plan is priced per country, see plans-page in app-api).
const formatCurrency = (cents: number, currency: string) => {
  return new Intl.NumberFormat(getIntlLocale(getLocale()), {
    style: 'currency',
    currency,
  }).format(cents / 100);
};

const planCurrency = (plan: Billing.BillingPlan) => plan.currency || 'USD';

/** Per seat per year; plans without a yearly price fall back to ten months. */
const yearlyPriceOf = (plan: Billing.BillingPlan) => plan.yearlyPrice || Math.round(plan.monthlyPrice * 10);

/** Whole-percent saving of annual over monthly billing, 0 when there is none. */
const annualSavingPercent = (plan: Billing.BillingPlan) =>
  plan.priceOnRequest || !plan.monthlyPrice
    ? 0
    : Math.max(0, Math.round((1 - yearlyPriceOf(plan) / (plan.monthlyPrice * 12)) * 100));

/** Largest annual saving across the plans shown, for the billing-cycle toggle label. */
const maxAnnualSavingPercent = (plans: Billing.BillingPlan[]) =>
  plans.reduce((max, plan) => Math.max(max, annualSavingPercent(plan)), 0);

type CheckoutCycle = 'monthly' | 'annually';

interface CheckoutPrices {
  pricePerSeat: number;
  seatsTotal: number;
  subtotal: number;
  isAnnual: boolean;
  annualPricePerSeat: number;
  monthlyPricePerSeat: number;
  currency: string;
  annualSaving: number;
}

// Calculate checkout prices
const computeCheckoutPrices = (
  plan: Billing.BillingPlan,
  billingCycle: CheckoutCycle,
  seatCount: number,
): CheckoutPrices => {
  const isAnnual = billingCycle === 'annually';
  const monthlyPricePerSeat = plan.monthlyPrice;
  const annualPricePerSeat = yearlyPriceOf(plan);
  const pricePerSeat = isAnnual ? annualPricePerSeat : monthlyPricePerSeat;

  const seatsTotal = pricePerSeat * billedSeats(plan, seatCount);

  return {
    pricePerSeat,
    seatsTotal,
    subtotal: seatsTotal,
    isAnnual,
    annualPricePerSeat,
    monthlyPricePerSeat,
    currency: planCurrency(plan),
    annualSaving: annualSavingPercent(plan),
  };
};

interface CheckoutProblem {
  error: string | null;
  /** What to do first, a line each, before the plan can change. */
  blockers: string[];
}

/** Why a plan can't be bought, in the view the person is looking at. */
function CheckoutProblemAlerts({ problem }: Readonly<{ problem: CheckoutProblem }>) {
  const { t } = useI18n();
  return (
    <>
      {problem.error && (
        <Alert variant="destructive" className="mt-4">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{problem.error}</AlertDescription>
        </Alert>
      )}
      {problem.blockers.length > 0 && (
        <Alert variant="destructive" className="mt-4">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            <p className="font-medium mb-2">{t.common.pricingDialog.cannotDowngrade}</p>
            <ul className="list-disc list-inside space-y-1">
              {problem.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

interface CheckoutViewProps {
  plan: Billing.BillingPlan;
  prices: CheckoutPrices;
  billingCycle: CheckoutCycle;
  onBillingCycleChange: (cycle: CheckoutCycle) => void;
  seatCount: number;
  /** The seats in use: the server refuses fewer. */
  minSeats: number;
  onSeatCountChange: (count: number) => void;
  /** Why the last checkout was refused. */
  problem: CheckoutProblem;
  /** True while a plan change / checkout redirect is in flight. */
  processing: boolean;
  onBack: () => void;
  onClose: () => void;
  onCheckout: () => void;
}

function CheckoutView({
  plan,
  prices,
  billingCycle,
  onBillingCycleChange,
  seatCount,
  minSeats,
  onSeatCountChange,
  problem,
  processing,
  onBack,
  onClose,
  onCheckout,
}: Readonly<CheckoutViewProps>) {
  const { t, format } = useI18n();
  const tp = t.common.pricingDialog;
  return (
    /* Checkout View */
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center px-4 h-[55px] border-b shrink-0">
        <Button variant="ghost" size="icon" className="h-7 w-7 mr-2" onClick={onBack}>
          <ChevronLeft className="h-4 w-4 translate-y-px" />
        </Button>
        <h2 className="text-base font-semibold flex-1">{tp.changeSummary}</h2>
        <Button variant="ghost" size="icon" className="h-5 w-5" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* Left side - Configuration */}
        <ScrollArea className="flex-1">
          <div className="px-6 pt-4 pb-6 space-y-6">
            <CheckoutProblemAlerts problem={problem} />

            {/* Plan header */}
            <div>
              <h3 className="text-sm font-semibold leading-none">{format(tp.upgradeTo, { plan: plan.name })}</h3>
              <Button
                type="button"
                variant="link"
                className="text-xs text-muted-foreground underline hover:text-foreground transition-colors leading-none mt-0.5 h-auto p-0"
                onClick={onBack}
              >
                {tp.changePlan}
              </Button>
            </div>

            <CheckoutBillingPeriod
              plan={plan}
              prices={prices}
              billingCycle={billingCycle}
              onBillingCycleChange={onBillingCycleChange}
            />
            <CheckoutSeats plan={plan} seatCount={seatCount} minSeats={minSeats} onSeatCountChange={onSeatCountChange} />
          </div>
        </ScrollArea>

        <CheckoutSummary
          plan={plan}
          prices={prices}
          seatCount={seatCount}
          processing={processing}
          onCheckout={onCheckout}
        />
      </div>
    </div>
  );
}

function CheckoutBillingPeriod({
  plan,
  prices,
  billingCycle,
  onBillingCycleChange,
}: Readonly<Pick<CheckoutViewProps, 'plan' | 'prices' | 'billingCycle' | 'onBillingCycleChange'>>) {
  const { t, format } = useI18n();
  const tp = t.common.pricingDialog;
  const options = plan.flatPrice ? t.settings.billing.planPrice : tp;
  return (
    <div className="space-y-2">
      <Label className="text-sm text-muted-foreground">{tp.billingPeriod}</Label>
      <Select value={billingCycle} onValueChange={(v) => onBillingCycleChange(v as 'monthly' | 'annually')}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="annually">
            <div className="flex items-center gap-2">
              <span>{format(options.annuallyOption, { price: formatCurrency(prices.annualPricePerSeat / 12, prices.currency) })}</span>
              {prices.annualSaving > 0 && (
                <Badge variant="secondary" className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-400 text-xs rounded-sm">{format(tp.save, { percent: prices.annualSaving })}</Badge>
              )}
            </div>
          </SelectItem>
          <SelectItem value="monthly">
            {format(options.monthlyOption, { price: formatCurrency(prices.monthlyPricePerSeat, prices.currency) })}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

function CheckoutSeats({
  plan,
  seatCount,
  minSeats,
  onSeatCountChange,
}: Readonly<Pick<CheckoutViewProps, 'plan' | 'seatCount' | 'minSeats' | 'onSeatCountChange'>>) {
  const { t, format } = useI18n();
  const tp = t.common.pricingDialog;
  if (plan.flatPrice) {
    const planPrice = t.settings.billing.planPrice;
    return (
      <div className="space-y-2">
        <Label className="text-sm text-muted-foreground">{planPrice.people}</Label>
        <p className="px-4 py-3 border rounded-lg text-sm">{planPeopleText(plan, planPrice)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Label className="text-sm text-muted-foreground">{tp.seats}</Label>
      <div className="flex items-center justify-between px-4 py-3 border rounded-lg">
        <div>
          <p className="text-sm font-medium">{tp.seats}</p>
          <p className="text-sm text-muted-foreground">
            {plan.maxMembers != null
              ? format(tp.seatsUpTo, { max: plan.maxMembers, plan: plan.name })
              : tp.purchaseAdditionalSeats}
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

function CheckoutSummary({
  plan,
  prices,
  seatCount,
  processing,
  onCheckout,
}: Readonly<Pick<
  CheckoutViewProps,
  'plan' | 'prices' | 'seatCount' | 'processing' | 'onCheckout'
>>) {
  const { t, format, plural } = useI18n();
  const tp = t.common.pricingDialog;
  const planPrice = t.settings.billing.planPrice;
  // A private person's order: a button that mentions paying, and its terms above it.
  const { data: liveSubscription } = useSubscription();
  const order = liveSubscription?.consumer?.order ?? null;
  const orderButtonText = useOrderButtonText();
  const orderCycle = prices.isAnnual ? 'yearly' : 'monthly';
  const orderAmount = formatCurrency(prices.subtotal, prices.currency);
  let totalLabel = prices.isAnnual ? tp.subtotalPerYear : tp.subtotalPerMonth;
  if (plan.priceIncludesVat) totalLabel = t.settings.billing.mollie.totalInclVat;
  return (
    <div className="w-[344px] border-l bg-muted/30 p-6 flex flex-col">
      <div className="flex-1 space-y-4">
        {/* Seats line item */}
        <div className="flex justify-between text-sm">
          <div>
            <p>{plan.flatPrice ? plan.name : format(plural(seatCount, tp.seatLine), { plan: plan.name })}</p>
            <p className="text-muted-foreground text-xs">
              {format(prices.isAnnual ? tp.atPricePerYear : tp.atPricePerMonth, { price: formatCurrency(prices.pricePerSeat, prices.currency) })}
            </p>
          </div>
          <span className="font-medium">{formatCurrency(prices.seatsTotal, prices.currency)}</span>
        </div>

        <Separator />

        <div className="flex justify-between text-sm">
          <span>{tp.subtotal}</span>
          <span className="font-medium">{formatCurrency(prices.subtotal, prices.currency)}</span>
        </div>

        <div className="flex justify-between text-sm">
          <span>{plan.priceIncludesVat ? planPrice.vatIncluded : tp.tax}</span>
          {!plan.priceIncludesVat && <span className="text-muted-foreground text-xs">{tp.calculatedAtCheckout}</span>}
        </div>

        <Separator />

        <div className="flex justify-between text-sm">
          <div className="flex items-center gap-1">
            <span>{totalLabel}</span>
            <TooltipProvider delayDuration={0}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-3.5 w-3.5 text-muted-foreground" />
                </TooltipTrigger>
                <TooltipContent side="top">
                  <p className="text-xs">{tp.finalPriceNote}</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <span className="font-semibold">{formatCurrency(prices.subtotal, prices.currency)}</span>
        </div>
      </div>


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
        onClick={onCheckout}
        disabled={processing}
      >
        {processing ? (
          <>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            {tp.redirecting}
          </>
        ) : (
          <>{order ? orderButtonText(order, orderCycle, orderAmount, 'now') : tp.continueToCheckout}</>
        )}
      </Button>
    </div>
  );
}

interface PlanCardProps {
  plan: Billing.BillingPlan;
  features: string[];
  highlighted: boolean;
  isCurrent: boolean;
  isContact: boolean;
  isAnnual: boolean;
  /** This plan's change is being processed. */
  isProcessing: boolean;
  /** Any plan change is being processed. */
  isPending: boolean;
  /** Show the "Processing..." state on the CTA. */
  showProcessing: boolean;
  buttonText: string;
  onSelect: () => void;
}

function PlanPrice({
  plan,
  isContact,
  isAnnual,
}: Readonly<Pick<PlanCardProps, 'plan' | 'isContact' | 'isAnnual'>>) {
  const t = useTranslations();
  // On request in the caller's country (admin console → Plan pricing), or a
  // sales-led plan without a price.
  const noPublicPrice = plan.priceOnRequest === true || (isContact && plan.monthlyPrice === 0);
  const saving = annualSavingPercent(plan);
  return (
  <div className="mb-1">
    <div className="flex items-center gap-2">
      <span className="text-3xl font-semibold">
        {noPublicPrice
          ? t('sweep.settings.billing.onRequest')
          : (
            <NumberFlow
              value={isAnnual
                ? Math.round(yearlyPriceOf(plan) / 12) / 100
                : plan.monthlyPrice / 100}
              format={{ style: 'currency', currency: planCurrency(plan), currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0, maximumFractionDigits: 2 }}
              transformTiming={{ duration: 400, easing: 'ease-out' }}
            />
          )}
      </span>
      {!noPublicPrice && isAnnual && saving > 0 && (
        <span className="text-xs font-medium text-blue-600 bg-blue-50 border border-blue-200 px-2 py-1 rounded-lg dark:bg-blue-950 dark:text-blue-400 dark:border-blue-800">
          {t('sweep.settings.billing.savePercent', { percent: saving })}
        </span>
      )}
    </div>
  </div>
  );
}

function PlanCta({
  isContact,
  isCurrent,
  highlighted,
  disabled,
  showProcessing,
  buttonText,
  onSelect,
}: Readonly<Pick<PlanCardProps, 'isContact' | 'isCurrent' | 'highlighted' | 'showProcessing' | 'buttonText' | 'onSelect'> & {
  disabled: boolean;
}>) {
  const { t } = useI18n();
  const tp = t.common.pricingDialog;
  if (isContact) {
    return (
      <EnterpriseContactForm
        trigger={
          <Button
            variant="outline"
            className="block w-full text-center px-4 py-2.5 rounded-xl text-sm font-medium transition-colors mt-6 bg-card border hover:bg-muted disabled:opacity-50"
            disabled={isCurrent}
          >
            {isCurrent ? tp.currentPlan : tp.contactSales}
          </Button>
        }
      />
    );
  }

  return (
    <Button
      variant={highlighted && !isCurrent ? 'default' : 'outline'}
      className={`block w-full text-center px-4 py-2.5 rounded-xl text-sm font-medium transition-colors mt-6 disabled:opacity-50 ${
        highlighted && !isCurrent
          ? 'bg-foreground text-background hover:bg-foreground/90'
          : 'bg-card border hover:bg-muted'
      }`}
      disabled={disabled}
      onClick={onSelect}
    >
      {showProcessing ? (
        <>
          <Loader2 className="h-4 w-4 mr-2 animate-spin inline" />
          {tp.processing}
        </>
      ) : (
        buttonText
      )}
    </Button>
  );
}

function PlanCard({
  plan,
  features,
  highlighted,
  isCurrent,
  isContact,
  isAnnual,
  isProcessing,
  isPending,
  showProcessing,
  buttonText,
  onSelect,
}: Readonly<PlanCardProps>) {
  const { t } = useI18n();
  const tp = t.common.pricingDialog;
  const planPrice = t.settings.billing.planPrice;
  let priceSubtitle = tp.perUserMonth;
  if (isContact) {
    priceSubtitle = tp.billedAnnually;
  } else {
    if (plan.flatPrice) priceSubtitle = isAnnual ? planPrice.flatMonthBilledAnnually : planPrice.flatMonth;
    else if (isAnnual) priceSubtitle = tp.perUserMonthBilledAnnually;
    priceSubtitle = markInclVat(plan, priceSubtitle, planPrice);
  }

  return (
    <div
      className={`relative p-[18px] rounded-2xl flex flex-col bg-card ${
        highlighted
          ? 'border border-blue-200 ring-4 ring-blue-50 dark:border-blue-800 dark:ring-blue-950'
          : 'border'
      }`}
    >
      {/* Plan name */}
      <h3 className="text-base font-medium mb-[21px]">{plan.name}</h3>

      <PlanPrice plan={plan} isContact={isContact} isAnnual={isAnnual} />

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

      <PlanCta
        isContact={isContact}
        isCurrent={isCurrent}
        highlighted={highlighted}
        disabled={isCurrent || isProcessing || isPending}
        showProcessing={showProcessing}
        buttonText={buttonText}
        onSelect={onSelect}
      />
    </div>
  );
}

// Decorative grid lines + corner plus icons around the plans grid.
function PlanGridDecorations({ planCount }: Readonly<{ planCount: number }>) {
  return (
    <>
      <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block -left-2 bg-border/50" style={{ maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />
      {planCount === 4 && (
        <>
          <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block bg-border/50" style={{ left: 'calc(25% - 4.5px)', maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />
          <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block bg-border/50" style={{ left: 'calc(50% - 0.5px)', maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />
          <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block bg-border/50" style={{ left: 'calc(75% + 3.5px)', maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />
        </>
      )}
      {planCount === 3 && (
        <>
          <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block bg-border/50" style={{ left: 'calc(33.33% - 2px)', maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />
          <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block bg-border/50" style={{ left: 'calc(66.66% + 1px)', maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />
        </>
      )}
      {planCount === 2 && (
        <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block bg-border/50" style={{ left: 'calc(50% - 0.5px)', maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />
      )}
      <div className="absolute -top-[9px] -bottom-[9px] w-px hidden sm:block -right-2 bg-border/50" style={{ maskImage: 'linear-gradient(to bottom, transparent, black 5%, black 95%, transparent)' }} />

      {/* Horizontal lines */}
      <div className="absolute -top-[9px] -left-2 -right-2 h-px hidden sm:block bg-border/50" style={{ maskImage: 'linear-gradient(to right, transparent, black 2%, black 98%, transparent)' }} />
      <div className="absolute -bottom-[9px] -left-2 -right-2 h-px hidden sm:block bg-border/50" style={{ maskImage: 'linear-gradient(to right, transparent, black 2%, black 98%, transparent)' }} />

      {/* Corner plus icons */}
      <Plus className="absolute -top-[9px] -left-2 w-3 h-3 text-border hidden sm:block -translate-x-[calc(50%-0.5px)] -translate-y-1/2 z-10" strokeWidth={3.5} />
      <Plus className="absolute -top-[9px] -right-2 w-3 h-3 text-border hidden sm:block translate-x-[calc(50%-0.5px)] -translate-y-1/2 z-10" strokeWidth={3.5} />
      <Plus className="absolute -bottom-[9px] -left-2 w-3 h-3 text-border hidden sm:block -translate-x-[calc(50%-0.5px)] translate-y-[calc(50%-0.5px)] z-10" strokeWidth={3.5} />
      <Plus className="absolute -bottom-[9px] -right-2 w-3 h-3 text-border hidden sm:block translate-x-[calc(50%-0.5px)] translate-y-[calc(50%-0.5px)] z-10" strokeWidth={3.5} />
    </>
  );
}

function getPlanGridColsClass(planCount: number): string {
  if (planCount === 4) return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-4';
  if (planCount === 3) return 'grid-cols-1 sm:grid-cols-3';
  return 'grid-cols-1 sm:grid-cols-2';
}

/** `text` with every occurrence of `term` emphasised; fragments are keyed by their offset. */
function highlightTerm(text: string, term: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (let at = term ? text.indexOf(term) : -1; at !== -1; at = text.indexOf(term, from)) {
    parts.push(
      <React.Fragment key={at}>
        {text.slice(from, at)}
        <span className="font-medium text-foreground">{term}</span>
      </React.Fragment>,
    );
    from = at + term.length;
  }
  parts.push(text.slice(from));
  return parts;
}

function FeatureHighlightBanner({
  featureHighlight,
  billingCycle,
  annualSaving,
  onToggle,
}: Readonly<{
  featureHighlight: NonNullable<PricingDialogProps['featureHighlight']>;
  billingCycle: 'monthly' | 'yearly';
  /** Whole-percent annual saving of the plans shown; 0 hides the label. */
  annualSaving: number;
  onToggle: () => void;
}>) {
  const { t, format } = useI18n();
  const tp = t.common.pricingDialog;
  return (
    <div className="rounded-2xl border bg-card px-5 h-[53px] flex items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{highlightTerm(featureHighlight.description, featureHighlight.feature)}</p>
      <div className="flex items-center gap-3 shrink-0">
        <span className="text-sm font-medium">{billingCycle === 'yearly' ? tp.annual : tp.monthly}</span>
        {billingCycle === 'yearly' && annualSaving > 0 && (
          <span className="text-sm font-medium text-green-600 -ml-1.5">{format(tp.saveInline, { percent: annualSaving })}</span>
        )}
        <Button
          variant="ghost"
          onClick={() => onToggle()}
          className={`relative w-8 h-5 rounded-full transition-colors p-0 ${
            billingCycle === 'yearly' ? 'bg-foreground' : 'bg-muted-foreground/20'
          }`}
        >
          <span
            className={`absolute top-1 left-1 w-3 h-3 bg-background rounded-full transition-transform ${
              billingCycle === 'yearly' ? 'translate-x-3' : 'translate-x-0'
            }`}
          />
        </Button>
      </div>
    </div>
  );
}


function PricingDialogInner({ open, onOpenChange, onPlanChanged, excludePlans = [], highlightPlan, featureHighlight }: Readonly<PricingDialogProps>) {
  const { t, format } = useI18n();
  const translate = useTranslations();
  const tp = t.common.pricingDialog;
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [allPlans, setAllPlans] = useState<Billing.BillingPlan[]>([]);
  const [subscription, setSubscription] = useState<Billing.Subscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [processingPlanId, setProcessingPlanId] = useState<string | null>(null);
  const [downgradeBlockers, setDowngradeBlockers] = useState<string[]>([]);
  const changePlanMutation = useChangePlan();
  const { getClient } = useAppApiClient();
  const [viewMode, setViewMode] = useState<'plans' | 'checkout'>('plans');
  const [selectedPlanForCheckout, setSelectedPlanForCheckout] = useState<Billing.BillingPlan | null>(null);

  // Checkout form state
  const [checkoutBillingCycle, setCheckoutBillingCycle] = useState<'monthly' | 'annually'>('monthly');
  /** The seats the person picked; `null` until then, which reads as the seats in use. */
  const [pickedSeats, setPickedSeats] = useState<number | null>(null);
  const { data: limits } = usePlanLimits(open);
  const minSeats = Math.max(1, limits?.data?.currentUsage.memberCount ?? 1);
  const checkoutSeatCount = Math.min(
    Math.max(minSeats, pickedSeats ?? minSeats),
    selectedPlanForCheckout?.maxMembers ?? Infinity,
  );

  // A checkout refused for want of billing details runs again once they are saved.
  const detailsGate = useBillingDetailsGate(t.settings.billing.mollie.billingDetailsRequired);
  const { data: settingsData } = useWorkspaceSettings();
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
    [settingsData],
  );
  // A partner sells WeldSuite in the workspace's country.
  const [territory, setTerritory] = useState<PartnerTerritoryErrorDetails | null>(null);

  // Fetch plans and subscription on open. `loadData` is intentionally
  // excluded — it's a plain function recreated every render (and itself
  // triggers state updates), so including it would refetch on every render
  // while the dialog is open instead of only when it opens.
  useEffect(() => {
    if (open) {
      void loadData();
      setViewMode('plans');
      setSelectedPlanForCheckout(null);
      track('Pricing Viewed');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    setDowngradeBlockers([]);

    try {
      const client = await getClient();
      // app-api GET /api/billing/plans-page — same payload, `{ data }` envelope;
      // a failure throws instead of returning `{ success: false, error }`.
      const result = await client.get<{
        data?: { plans: Billing.BillingPlan[]; subscription: Billing.Subscription | null };
      }>('/billing/plans-page');
      if (result.data) {
        // Sort by displayOrder and filter active plans
        const sortedPlans = (result.data.plans || [])
          .filter((p: Billing.BillingPlan) => p.isActive)
          .sort((a: Billing.BillingPlan, b: Billing.BillingPlan) => a.displayOrder - b.displayOrder);
        setAllPlans(sortedPlans);
        setSubscription(result.data.subscription || null);
      } else {
        setError(tp.failedToLoadPlans);
      }
    } catch {
      setError(tp.failedToLoadPricing);
    } finally {
      setLoading(false);
    }
  };

  // Filter excluded plans for display (show all plans including current).
  // Free is only listed as the current plan: it is no longer offered, and
  // POST /billing/checkout rejects it, so it can never be a target.
  const displayPlans = offeredPlans(allPlans, subscription?.planId).filter(
    (p) => !excludePlans.includes(p.name.toLowerCase()),
  );


  const isDowngrade = (plan: Billing.BillingPlan) => {
    if (!subscription) return false;
    const currentPlan = allPlans.find(p => p.id === subscription.planId);
    if (!currentPlan) return false;
    // Ladder position, not price: an on-request plan carries no price.
    return plan.displayOrder < currentPlan.displayOrder;
  };

  const isUpgrade = (plan: Billing.BillingPlan) => {
    if (!subscription) return true; // No subscription = everything is an upgrade
    const currentPlan = allPlans.find(p => p.id === subscription.planId);
    if (!currentPlan) return true;
    return plan.displayOrder > currentPlan.displayOrder;
  };

  const handleSelectPlan = (plan: Billing.BillingPlan) => {
    if (processingPlanId) return;
    if (isPlanCurrent(plan)) return;

    // Enterprise requires contact
    if (isContactPlan(plan)) {
      return;
    }

    // For paid plans, show the checkout view
    if (plan.monthlyPrice > 0) {
      setSelectedPlanForCheckout(plan);
      setPickedSeats(null);
      setError(null);
      setDowngradeBlockers([]);
      setViewMode('checkout');
      return;
    }

    // Without a price there is nothing to configure
    void changePlan(plan, 1, billingCycle);
  };

  const { confirmLockedApps, planChangeBlockers, lockedAppsDialog } = useLockedAppsConfirm();

  // Asked for every change, not only downgrades: Free has every app, so even
  // an upgrade from it can lock installed ones.
  const isPlanAllowed = async (plan: Billing.BillingPlan): Promise<boolean> => {
    const client = await getClient();
    const validation = await client.post<{ data?: Billing.DowngradeValidationResult }>('/billing/validate-downgrade', {
      planId: plan.id,
    });
    if (validation.data && !validation.data.canDowngrade) {
      setDowngradeBlockers(planChangeBlockers(plan.name, validation.data));
      return false;
    }
    return confirmLockedApps(plan.name, validation.data?.lockedApps);
  };

  // Pay on Mollie's page, or confirm the change. True when the page navigates away.
  const followCheckoutResult = (plan: Billing.BillingPlan, result: BillingCheckoutResult): boolean => {
    // A first checkout, or the difference a running subscription has to pay
    // first because the saved payment method was refused.
    const redirect = result.url ?? (result.paymentRequired ? result.paymentUrl : undefined);
    if (redirect) {
      window.location.href = redirect;
      return true;
    }
    if (!result.success) {
      setError(tp.failedToCreateCheckout);
      return false;
    }
    // A cheaper plan or another billing period waits for the period end.
    toast.success(
      result.scheduled && result.effectiveAt
        ? format(t.settings.billing.mollie.planScheduled, { date: formatLocalized(new Date(result.effectiveAt), 'do MMM yyyy') })
        : translate('sweep.settings.billing.toasts.planChanged', { name: plan.name }),
    );
    backToPlans();
    onPlanChanged?.();
    onOpenChange(false);
    return false;
  };

  const changePlan = async (plan: Billing.BillingPlan, seats: number, cycle: 'monthly' | 'yearly') => {
    setProcessingPlanId(plan.id);
    setError(null);
    setDowngradeBlockers([]);

    try {
      if (await isPlanAllowed(plan)) {
        const result = await changePlanMutation.mutateAsync({ planId: plan.id, seats, cycle });
        // Leaving for the payment page: the button stays busy until it loads.
        if (followCheckoutResult(plan, result)) return;
      }
    } catch (err) {
      handleRefusal(err, () => void changePlan(plan, seats, cycle));
    }
    setProcessingPlanId(null);
  };

  const handleRefusal = (err: unknown, retry: () => void) => {
    if (detailsGate.intercept(err, retry)) return;
    const territoryDetails = territoryErrorDetails(err);
    if (territoryDetails) setTerritory(territoryDetails);
    else setError(err instanceof Error ? err.message : tp.errorOccurred);
  };

  const handleCheckout = () => {
    if (!selectedPlanForCheckout) return;
    void changePlan(
      selectedPlanForCheckout,
      billedSeats(selectedPlanForCheckout, checkoutSeatCount),
      checkoutBillingCycle === 'annually' ? 'yearly' : 'monthly',
    );
  };

  const getButtonText = (plan: Billing.BillingPlan) => {
    if (isPlanCurrent(plan)) return tp.currentPlan;
    if (isContactPlan(plan)) return tp.contactSales;
    if (isUpgrade(plan)) return tp.upgrade;
    if (isDowngrade(plan)) return tp.downgrade;
    return tp.selectPlan;
  };

  const getPlanFeatures = (plan: Billing.BillingPlan): string[] =>
    planCardFeatures(plan, t.settings.billingComparison.planCard, getIntlLocale(getLocale()));

  const isPlanHighlighted = (plan: Billing.BillingPlan): boolean => {
    if (highlightPlan) {
      return plan.name.toLowerCase() === highlightPlan.toLowerCase();
    }
    return plan.highlighted || plan.slug === 'scale';
  };

  const isContactPlan = (plan: Billing.BillingPlan): boolean => {
    return plan.requiresContact || plan.name.toLowerCase() === 'enterprise';
  };

  const isPlanCurrent = (plan: Billing.BillingPlan): boolean => {
    return plan.id === subscription?.planId;
  };

  const checkoutPrices = selectedPlanForCheckout
    ? computeCheckoutPrices(
        selectedPlanForCheckout,
        checkoutBillingCycle,
        checkoutSeatCount,
      )
    : null;

  const backToPlans = () => {
    setViewMode('plans');
    setSelectedPlanForCheckout(null);
    setError(null);
    setDowngradeBlockers([]);
  };

  const problem: CheckoutProblem = { error, blockers: downgradeBlockers };

  let plansContent: React.ReactNode;
  if (loading) {
    plansContent = <PageLoader fullScreen={false} />;
  } else if (error && displayPlans.length === 0) {
    plansContent = (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  } else {
    plansContent = (
      <>
        {/* Feature highlight banner with billing toggle */}
        {featureHighlight && (
          <FeatureHighlightBanner
            featureHighlight={featureHighlight}
            billingCycle={billingCycle}
            annualSaving={maxAnnualSavingPercent(displayPlans)}
            onToggle={() => setBillingCycle(billingCycle === 'yearly' ? 'monthly' : 'yearly')}
          />
        )}

        <CheckoutProblemAlerts problem={problem} />

        {/* Plans Grid with decorative lines */}
        <div className="relative overflow-visible mt-[17px]">
          <PlanGridDecorations planCount={displayPlans.length} />

          <div className={cn('grid gap-4', getPlanGridColsClass(displayPlans.length))}>
          {displayPlans.map((plan) => {
            const isProcessing = processingPlanId === plan.id;

            return (
              <PlanCard
                key={plan.id}
                plan={plan}
                features={getPlanFeatures(plan)}
                highlighted={isPlanHighlighted(plan)}
                isCurrent={isPlanCurrent(plan)}
                isContact={isContactPlan(plan)}
                isAnnual={billingCycle === 'yearly'}
                isProcessing={isProcessing}
                isPending={processingPlanId !== null}
                showProcessing={isProcessing}
                buttonText={getButtonText(plan)}
                onSelect={() => handleSelectPlan(plan)}
              />
            );
          })}
          </div>
        </div>

      </>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {lockedAppsDialog}
      <TerritoryDialog
        open={territory !== null}
        onOpenChange={(next) => !next && setTerritory(null)}
        details={territory}
      />
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />
      <DialogContent
        className={cn(
          "sm:max-w-[960px] max-h-[90vh] !duration-0 !animate-none p-0 overflow-hidden gap-0",
          viewMode === 'checkout' && "h-[616px]"
        )}
        showCloseButton={viewMode !== 'checkout'}
      >
        {viewMode === 'checkout' && selectedPlanForCheckout && checkoutPrices ? (
          <CheckoutView
            plan={selectedPlanForCheckout}
            prices={checkoutPrices}
            billingCycle={checkoutBillingCycle}
            onBillingCycleChange={setCheckoutBillingCycle}
            seatCount={checkoutSeatCount}
            minSeats={minSeats}
            onSeatCountChange={setPickedSeats}
            problem={problem}
            processing={!!processingPlanId}
            onBack={backToPlans}
            onClose={() => onOpenChange(false)}
            onCheckout={handleCheckout}
          />
        ) : (
          /* Plans View */
          <ScrollArea className="max-h-[90vh]">
            <div className="p-8">
            <DialogHeader className="text-center mb-8">
              <DialogTitle className="text-xl font-medium">
                {subscription ? tp.upgradePlan : tp.choosePlan}
              </DialogTitle>
            </DialogHeader>

        {plansContent}
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The plan picker for workspaces billed directly. A partner-managed workspace
 * has nothing to buy here (its partner bills it), so it gets the partner's
 * contact details instead and never loads or checks out WeldSuite plans.
 */
export function PricingDialog(props: Readonly<PricingDialogProps>) {
  const { data: managed } = useManagedBilling();
  if (managed) {
    return <ManagedPricingDialog open={props.open} onOpenChange={props.onOpenChange} partner={managed.partner} />;
  }
  return <PricingDialogInner {...props} />;
}
