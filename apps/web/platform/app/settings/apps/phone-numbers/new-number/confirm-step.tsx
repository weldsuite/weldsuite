import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { z } from 'zod';
import type {
  AvailableDid,
  InsufficientTokensDetails,
  NumberGroup,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { CheckoutSummaryRow } from '@weldsuite/ui/components/checkout-layout';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { getLocale, getTranslations } from '@/lib/i18n';
import { toE164 } from '@/lib/telephony/registration';
import { localizedCountryName } from './countries';
import { numberTypeText, tokensText } from './number-step';

export interface ConfirmValues {
  serviceDescription: string;
  displayName: string;
}

export interface ConfirmStepProps {
  group: NumberGroup;
  /** The id of the step's form, for the pay button in the purchase summary. */
  formId: string;
  serviceDescriptionRequired: boolean;
  values: ConfirmValues;
  onValuesChange: (values: ConfirmValues) => void;
  /** The bought tokens, which alone pay for a number; null while unknown. */
  boughtTokens: number | null;
  /** The person may top up (billing:manage). */
  canTopUp: boolean;
  onTopUp: () => void;
  /** The purchase was refused for lack of tokens. */
  insufficient: InsufficientTokensDetails | null;
  isPaying: boolean;
  onPay: (values: ConfirmValues) => void;
}

/**
 * Step: what the carrier still asks and the terms, then pay from the bought
 * tokens. What is bought and its price are in the purchase summary beside it
 * ({@link PurchaseSummary}), with the pay button ({@link PayButton}).
 */
export function ConfirmStep({
  group,
  formId,
  serviceDescriptionRequired,
  values,
  onValuesChange,
  boughtTokens,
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
      }),
    [serviceDescriptionRequired, t],
  );
  const form = useForm<ConfirmValues>({ resolver: zodResolver(schema), defaultValues: values, mode: 'onBlur' });

  useEffect(() => {
    const subscription = form.watch((next) =>
      onValuesChange({ serviceDescription: next.serviceDescription ?? '', displayName: next.displayName ?? '' }),
    );
    return () => subscription.unsubscribe();
  }, [form, onValuesChange]);

  const shortfall = boughtTokens === null ? 0 : Math.max(0, group.firstChargeTokens - boughtTokens);
  const lacking = insufficient !== null || shortfall > 0;

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold">{t.confirm.title}</h2>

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

          <p className="text-xs text-muted-foreground">
            {fillTemplate(t.confirm.terms, { monthly: tokensText(group.monthlyPriceTokens, t) })}
          </p>
        </form>
      </Form>
    </div>
  );
}

type NewNumberText = ReturnType<typeof getTranslations<'settings'>>['phoneNumbers']['newNumber'];

/** The purchase summary beside the steps: the number, where it is from, what it costs each month and the bought tokens. */
export function PurchaseSummary({
  group,
  picked,
  country,
  boughtTokens,
}: Readonly<{ group: NumberGroup; picked: AvailableDid | null; country: string; boughtTokens: number | null }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  return (
    <dl className="space-y-3">
      <CheckoutSummaryRow label={t.confirm.numberRow}>{numberRowText(picked, group, t)}</CheckoutSummaryRow>
      <CheckoutSummaryRow label={t.confirm.countryRow}>{localizedCountryName(country)}</CheckoutSummaryRow>
      <CheckoutSummaryRow label={t.confirm.typeRow}>{numberTypeText(group.numberType, t)}</CheckoutSummaryRow>
      <CheckoutSummaryRow label={t.confirm.monthlyRow}>{tokensText(group.monthlyPriceTokens, t)}</CheckoutSummaryRow>
      {boughtTokens === null ? null : (
        <CheckoutSummaryRow label={t.confirm.balanceRow}>{tokensText(boughtTokens, t)}</CheckoutSummaryRow>
      )}
    </dl>
  );
}

/** What is charged when paying: the rest of this month, pro rata. The total at the bottom of the summary. */
export function ChargedNow({ group }: Readonly<{ group: NumberGroup }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  return (
    <div className="space-y-1">
      <dl>
        <CheckoutSummaryRow label={t.confirm.chargeRow} className="text-base">
          <span className="font-semibold">{tokensText(group.firstChargeTokens, t)}</span>
        </CheckoutSummaryRow>
      </dl>
      <p className="text-xs text-muted-foreground">{t.search.firstChargeHint}</p>
    </div>
  );
}

/** The pay button of the purchase summary: it sends the confirm step's form (`formId`). */
export function PayButton({
  formId,
  isPaying,
  canPay,
  firstChargeTokens,
}: Readonly<{ formId: string; isPaying: boolean; canPay: boolean; firstChargeTokens: number }>) {
  return (
    <Button type="submit" form={formId} size="lg" className="w-full shadow-none" disabled={isPaying || !canPay}>
      <PayLabel isPaying={isPaying} firstChargeTokens={firstChargeTokens} />
    </Button>
  );
}

/** The number row: the picked number, else any number of the group's area. */
function numberRowText(picked: AvailableDid | null, group: NumberGroup, t: NewNumberText): string {
  if (picked) return toE164(picked.number);
  return group.areaName ? fillTemplate(t.search.anyNumber, { area: group.areaName }) : t.search.anyNumberNoArea;
}

/** Why the tokens fall short: the server's figures when it sent them, else the plain notice. */
function insufficientText(insufficient: InsufficientTokensDetails | null, t: NewNumberText): string {
  if (insufficient?.required === undefined || insufficient.currentBalance === undefined) return t.confirm.insufficient;
  return fillTemplate(t.confirm.insufficientDetail, {
    required: tokensText(insufficient.required, t),
    balance: tokensText(insufficient.currentBalance, t),
  });
}

/** Not enough bought tokens: how many are missing, and a top-up when the person may buy them. */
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
function PayLabel({ isPaying, firstChargeTokens }: Readonly<{ isPaying: boolean; firstChargeTokens: number }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  if (!isPaying) return <>{fillTemplate(t.confirm.pay, { price: tokensText(firstChargeTokens, t) })}</>;
  return (
    <>
      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
      {t.confirm.paying}
    </>
  );
}
