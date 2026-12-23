import { useEffect, useMemo } from 'react';
import { useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { z } from 'zod';
import { topUpPriceCents, type AutoTopUpSettings } from '@weldsuite/app-api-client/schemas/credits';
import type {
  AvailableDid,
  InsufficientTokensDetails,
  NumberBilling,
  NumberGroup,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { CheckoutSummaryRow } from '@weldsuite/ui/components/checkout-layout';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { getLocale, getTranslations } from '@/lib/i18n';
import {
  billingProblem,
  creditsText,
  euroText,
  priceText,
  type NumberBillingProblem,
} from '@/lib/telephony/number-billing';
import { toE164 } from '@/lib/telephony/registration';
import { BillingProblemBanner } from './billing-problem-banner';
import { localizedCountryName } from './countries';
import { numberTypeText } from './number-step';

export interface ConfirmValues {
  serviceDescription: string;
  displayName: string;
  /** Switch the wallet's auto top-up on with the purchase, so calls don't run dry. */
  autoTopUp: boolean;
}

export interface ConfirmStepProps {
  group: NumberGroup;
  /** The id of the step's form, for the pay button in the purchase summary. */
  formId: string;
  serviceDescriptionRequired: boolean;
  values: ConfirmValues;
  onValuesChange: (values: ConfirmValues) => void;
  /** Who pays for the number: the plan's bill or bought credits. */
  billing: NumberBilling;
  /** What the plan's billing refused the purchase for. */
  refusal: NumberBillingProblem | null;
  /** The bought credits, which alone pay for a number the plan doesn't; null while unknown. */
  boughtTokens: number | null;
  /** The auto top-up to offer with the purchase; null when there is nothing to offer. */
  autoTopUp: AutoTopUpSettings | null;
  /** The person may top up and see to the bill (billing:manage). */
  canTopUp: boolean;
  onTopUp: () => void;
  /** The purchase was refused for lack of credits. */
  insufficient: InsufficientTokensDetails | null;
  isPaying: boolean;
  onPay: (values: ConfirmValues) => void;
}

/**
 * Step: what the carrier still asks and the terms, then pay on the plan's bill
 * or from bought credits. What is bought and its price are in the purchase summary beside it
 * ({@link PurchaseSummary}), with the pay button ({@link PayButton}).
 */
export function ConfirmStep({
  group,
  formId,
  serviceDescriptionRequired,
  values,
  onValuesChange,
  billing,
  refusal,
  boughtTokens,
  autoTopUp,
  canTopUp,
  onTopUp,
  insufficient,
  isPaying,
  onPay,
}: Readonly<ConfirmStepProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;

  const schema = useMemo(
    () =>
      z.object({
        serviceDescription: serviceDescriptionRequired
          ? z.string().trim().min(1, t.identity.errors.required)
          : z.string(),
        displayName: z.string(),
        autoTopUp: z.boolean(),
      }),
    [serviceDescriptionRequired, t],
  );
  const form = useForm<ConfirmValues>({ resolver: zodResolver(schema), defaultValues: values, mode: 'onBlur' });

  useEffect(() => {
    const subscription = form.watch((next) =>
      onValuesChange({
        serviceDescription: next.serviceDescription ?? '',
        displayName: next.displayName ?? '',
        autoTopUp: next.autoTopUp ?? false,
      }),
    );
    return () => subscription.unsubscribe();
  }, [form, onValuesChange]);

  const problem = refusal ?? billingProblem(billing);
  const creditsPay = billing.payer === 'credits';
  const shortfall = !creditsPay || boughtTokens === null ? 0 : Math.max(0, group.firstChargeTokens - boughtTokens);
  const lacking = insufficient !== null || shortfall > 0;

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold">{t.confirm.title}</h2>

      {problem ? <BillingProblemBanner problem={problem} canManageBilling={canTopUp} /> : null}

      {lacking ? (
        <InsufficientBanner insufficient={insufficient} shortfall={shortfall} canTopUp={canTopUp} onTopUp={onTopUp} />
      ) : null}

      <Form {...form}>
        <form
          id={formId}
          onSubmit={form.handleSubmit((v) => onPay(v))}
          noValidate
          className="space-y-4"
          aria-label={t.confirm.title}
        >
          {serviceDescriptionRequired ? (
            <FormField
              control={form.control}
              name="serviceDescription"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.confirm.serviceDescriptionLabel}</FormLabel>
                  <FormControl>
                    <Textarea {...field} rows={3} maxLength={500} disabled={isPaying} />
                  </FormControl>
                  <FormDescription>{t.confirm.serviceDescriptionHint}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          ) : null}
          <FormField
            control={form.control}
            name="displayName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t.confirm.displayNameLabel}</FormLabel>
                <FormControl>
                  <Input {...field} placeholder={t.confirm.displayNamePlaceholder} maxLength={80} disabled={isPaying} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {autoTopUp ? <AutoTopUpOffer form={form} settings={autoTopUp} disabled={isPaying} /> : null}

          <p className="text-xs text-muted-foreground">{termsText(group, billing, t)}</p>
        </form>
      </Form>
    </div>
  );
}

type NewNumberText = ReturnType<typeof getTranslations<'settings'>>['phoneNumbers']['newNumber'];

/** When and from what the number is charged. */
function termsText(group: NumberGroup, billing: NumberBilling, t: NewNumberText): string {
  const monthly = priceText(group.monthlyPriceTokens, billing, t);
  if (billing.payer === 'credits') return fillTemplate(t.confirm.terms, { monthly });
  if (billing.renewsAt === null) return fillTemplate(t.confirm.termsNoPlan, { monthly });
  return fillTemplate(t.confirm.termsPlan, {
    monthly,
    date: new Intl.DateTimeFormat(getLocale(), { dateStyle: 'long' }).format(new Date(billing.renewsAt)),
  });
}

/** Switching auto top-up on with the purchase, off unless the person ticks it: it charges their payment method. */
function AutoTopUpOffer({
  form,
  settings,
  disabled,
}: Readonly<{ form: UseFormReturn<ConfirmValues>; settings: AutoTopUpSettings; disabled: boolean }>) {
  const { newNumber: t } = getTranslations('settings').phoneNumbers;
  const wallet = getTranslations('settings').billing.creditsWallet.autoTopUp;
  const count = (credits: number) => new Intl.NumberFormat(getLocale()).format(credits);
  return (
    <FormField
      control={form.control}
      name="autoTopUp"
      render={({ field }) => (
        <FormItem className="flex items-start gap-2 space-y-0">
          <FormControl>
            <Checkbox
              ref={field.ref}
              name={field.name}
              checked={field.value}
              onBlur={field.onBlur}
              onCheckedChange={(checked) => field.onChange(checked === true)}
              disabled={disabled}
            />
          </FormControl>
          <div className="space-y-1">
            <FormLabel>{t.confirm.autoTopUpLabel}</FormLabel>
            <FormDescription className="text-xs">
              {fillTemplate(wallet.summary, {
                threshold: count(settings.threshold),
                amount: count(settings.amount),
                price: euroText(topUpPriceCents(settings.amount)),
              })}{' '}
              {wallet.onceADay}
            </FormDescription>
          </div>
        </FormItem>
      )}
    />
  );
}

/**
 * The purchase summary beside the steps: the number, where it is from, what it
 * costs each month, and the credits that pay for it or, where the plan's bill
 * does, for its calls.
 */
export function PurchaseSummary({
  group,
  picked,
  country,
  billing,
  credits,
  boughtTokens,
}: Readonly<{
  group: NumberGroup;
  picked: AvailableDid | null;
  country: string;
  billing: NumberBilling;
  /** The credit balance, which pays for the calls; null while unknown. */
  credits: number | null;
  /** The bought part of it, which alone pays for a number the plan doesn't; null while unknown. */
  boughtTokens: number | null;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  const creditsPay = billing.payer === 'credits';
  const balance = creditsPay ? boughtTokens : credits;
  return (
    <dl className="space-y-3">
      <CheckoutSummaryRow label={t.confirm.numberRow}>{numberRowText(picked, group, t)}</CheckoutSummaryRow>
      <CheckoutSummaryRow label={t.confirm.countryRow}>{localizedCountryName(country)}</CheckoutSummaryRow>
      <CheckoutSummaryRow label={t.confirm.typeRow}>{numberTypeText(group.numberType, t)}</CheckoutSummaryRow>
      <CheckoutSummaryRow label={t.confirm.monthlyRow}>
        {priceText(group.monthlyPriceTokens, billing, t)}
      </CheckoutSummaryRow>
      {balance === null ? null : (
        <CheckoutSummaryRow label={creditsPay ? t.confirm.balanceRow : t.confirm.callCreditsRow}>
          {creditsText(balance, t)}
        </CheckoutSummaryRow>
      )}
    </dl>
  );
}

/** What the charge now covers: the rest of the month of whoever pays it. */
function firstChargeHint(billing: NumberBilling, t: NewNumberText): string {
  switch (billing.payer) {
    case 'plan':
      return t.search.firstChargeHintPlan;
    case 'plan_required':
      return t.search.firstChargeHintFirstMonth;
    default:
      return t.search.firstChargeHint;
  }
}

/** What is charged when paying: the rest of the month, pro rata. The total at the bottom of the summary. */
export function ChargedNow({ group, billing }: Readonly<{ group: NumberGroup; billing: NumberBilling }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  return (
    <div className="space-y-1">
      <dl>
        <CheckoutSummaryRow label={t.confirm.chargeRow} className="text-base">
          <span className="font-semibold">{priceText(group.firstChargeTokens, billing, t)}</span>
        </CheckoutSummaryRow>
      </dl>
      <p className="text-xs text-muted-foreground">{firstChargeHint(billing, t)}</p>
    </div>
  );
}

/** The pay button of the purchase summary: it sends the confirm step's form (`formId`). */
export function PayButton({
  formId,
  isPaying,
  canPay,
  firstCharge,
  billing,
}: Readonly<{ formId: string; isPaying: boolean; canPay: boolean; firstCharge: number; billing: NumberBilling }>) {
  return (
    <Button type="submit" form={formId} size="lg" className="w-full shadow-none" disabled={isPaying || !canPay}>
      <PayLabel isPaying={isPaying} firstCharge={firstCharge} billing={billing} />
    </Button>
  );
}

/** The number row: the picked number, else any number of the group's area. */
function numberRowText(picked: AvailableDid | null, group: NumberGroup, t: NewNumberText): string {
  if (picked) return toE164(picked.number);
  return group.areaName ? fillTemplate(t.search.anyNumber, { area: group.areaName }) : t.search.anyNumberNoArea;
}

/** Why the credits fall short: the server's figures when it sent them, else the plain notice. */
function insufficientText(insufficient: InsufficientTokensDetails | null, t: NewNumberText): string {
  if (insufficient?.required === undefined || insufficient.currentBalance === undefined) return t.confirm.insufficient;
  return fillTemplate(t.confirm.insufficientDetail, {
    required: creditsText(insufficient.required, t),
    balance: creditsText(insufficient.currentBalance, t),
  });
}

/** Not enough bought credits: how many are missing, and a top-up when the person may buy them. */
function InsufficientBanner({
  insufficient,
  shortfall,
  canTopUp,
  onTopUp,
}: Readonly<{
  insufficient: InsufficientTokensDetails | null;
  shortfall: number;
  canTopUp: boolean;
  onTopUp: () => void;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  const locale = getLocale();
  return (
    <InfoBanner
      variant="warning"
      title={t.confirm.insufficientTitle}
      action={
        canTopUp ? (
          <Button type="button" size="sm" variant="outline" onClick={onTopUp}>
            {t.confirm.topUp}
          </Button>
        ) : undefined
      }
    >
      {insufficientText(insufficient, t)}{' '}
      {shortfall > 0
        ? fillTemplate(t.confirm.notEnough, { shortfall: new Intl.NumberFormat(locale).format(shortfall) })
        : null}
      {canTopUp ? null : ` ${t.confirm.topUpDenied}`}
    </InfoBanner>
  );
}

/** The pay button's label: the price, or a spinner while paying. */
function PayLabel({
  isPaying,
  firstCharge,
  billing,
}: Readonly<{ isPaying: boolean; firstCharge: number; billing: NumberBilling }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  if (!isPaying) {
    const label = billing.payer === 'credits' ? t.confirm.pay : t.confirm.payPlan;
    return <>{fillTemplate(label, { price: priceText(firstCharge, billing, t) })}</>;
  }
  return (
    <>
      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
      {t.confirm.paying}
    </>
  );
}
