import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@weldsuite/ui/components/alert';
import { Button } from '@weldsuite/ui/components/button';
import { Label } from '@weldsuite/ui/components/label';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { Switch } from '@weldsuite/ui/components/switch';
import {
  AUTO_TOP_UP_THRESHOLD_MAX,
  AUTO_TOP_UP_THRESHOLD_MIN,
  TOP_UP_MAX_CREDITS,
  TOP_UP_MIN_CREDITS,
  isAutoTopUpThreshold,
  isTopUpAmount,
  topUpPriceCents,
  type AutoTopUpSettings as Settings,
} from '@weldsuite/app-api-client/schemas/credits';
import { useAutoTopUp, useUpdateAutoTopUp } from '@/hooks/queries/use-billing-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { apiErrorCode } from '@/lib/partner/api-errors';
import { formatBillingAmount } from './billing-details';

interface AutoTopUpSettingsProps {
  /** `billing:manage`: the settings are read and saved with it. */
  canManage: boolean;
  /** A line under the price (excl. VAT with plan billing on Mollie). */
  priceNote?: string;
}

/**
 * The wallet's auto top-up (ADR BILL-018): buys credits on the plan's Mollie
 * payment method when the balance drops below a set level, at most once a
 * day. A failed charge turns it off. Shown only where the install can run it.
 */
export function AutoTopUpSettings({ canManage, priceNote }: Readonly<AutoTopUpSettingsProps>) {
  const { t } = useI18n();
  const ta = t.settings.billing.creditsWallet.autoTopUp;
  const titleId = useId();
  const { data: settings } = useAutoTopUp(canManage);

  if (!canManage || !settings?.available) return null;

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="text-base font-semibold mb-1">
        {ta.title}
      </h2>
      <p className="text-sm text-muted-foreground mb-4">{ta.description}</p>
      {/* Mounted once the settings are read, so it starts from them. */}
      <AutoTopUpForm settings={settings} priceNote={priceNote} />
    </section>
  );
}

/** How long an error found on leaving a field waits before it is read out. */
const ANNOUNCE_DELAY_MS = 500;

/**
 * A whole-number field's state: its error shows once the field is left after
 * an edit, or the form is sent, and goes as soon as the value is valid.
 */
function useCountField(initial: number, valid: (value: number | undefined) => value is number) {
  const [value, setValue] = useState<number | undefined>(initial);
  const [edited, setEdited] = useState(false);
  const [showError, setShowError] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  return {
    value,
    valid: valid(value),
    showError,
    ref,
    setShowError,
    onValueChange: (next: number | undefined) => {
      setValue(next);
      setEdited(true);
      if (showError && valid(next)) setShowError(false);
    },
    /** Whether leaving the field shows a new error. */
    leave: () => {
      if (!edited || valid(value) || showError) return false;
      setShowError(true);
      return true;
    },
  };
}

type CountField = ReturnType<typeof useCountField>;

function AutoTopUpForm({ settings, priceNote }: Readonly<{ settings: Settings; priceNote?: string }>) {
  const { t, language, format } = useI18n();
  const ts = t.settings.billing.creditsWallet;
  const ta = ts.autoTopUp;
  const { intlLocale, formatMedium, formatPattern } = useDateLocale();
  const update = useUpdateAutoTopUp();
  const id = useId();
  const ids = {
    enabled: `${id}-enabled`,
    noMethod: `${id}-no-method`,
    threshold: `${id}-threshold`,
    amount: `${id}-amount`,
  };

  const [enabled, setEnabled] = useState(settings.enabled);
  const threshold = useCountField(settings.threshold, isAutoTopUpThreshold);
  const amount = useCountField(settings.amount, isTopUpAmount);
  // One polite live region: an error found on leaving a field is read out
  // after whatever took focus next.
  const [announcement, setAnnouncement] = useState('');
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(announceTimer.current), []);

  const count = (credits: number) => credits.toLocaleString(intlLocale);
  const price = (credits: number) => formatBillingAmount(topUpPriceCents(credits), 'EUR', language);
  const thresholdError = format(ts.amountError, {
    min: count(AUTO_TOP_UP_THRESHOLD_MIN),
    max: count(AUTO_TOP_UP_THRESHOLD_MAX),
  });
  const amountError = format(ts.amountError, { min: count(TOP_UP_MIN_CREDITS), max: count(TOP_UP_MAX_CREDITS) });
  // Off, it can always be turned off; on, it needs a payment method to charge.
  const switchDisabled = update.isPending || (!settings.paymentMethod && !enabled);

  const leave = (field: CountField, label: string, error: string) => {
    if (!field.leave()) return;
    clearTimeout(announceTimer.current);
    announceTimer.current = setTimeout(() => setAnnouncement(`${label}: ${error}`), ANNOUNCE_DELAY_MS);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (update.isPending) return;
    if (!isAutoTopUpThreshold(threshold.value) || !isTopUpAmount(amount.value)) {
      const invalid = [threshold, amount].filter((field) => !field.valid);
      for (const field of invalid) field.setShowError(true);
      // Focus reads the first wrong field and its error out.
      invalid[0]?.ref.current?.focus();
      return;
    }
    try {
      await update.mutateAsync({ enabled, threshold: threshold.value, amount: amount.value });
      toast.success(ta.saved);
    } catch (error) {
      toast.error(apiErrorCode(error) === 'PAYMENT_METHOD_REQUIRED' ? ta.paymentMethodRequired : ta.saveFailed);
    }
  };

  return (
    <div className="border rounded-xl p-4 max-w-xl space-y-4">
      {settings.failedAt && !settings.enabled && (
        // A state the page opens on, not news: a status, not an alert.
        <Alert variant="destructive" role="status">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{format(ta.failed, { date: formatMedium(settings.failedAt) })}</AlertDescription>
        </Alert>
      )}

      <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={ids.enabled}>{ta.enable}</Label>
            <Switch
              id={ids.enabled}
              checked={enabled}
              onCheckedChange={setEnabled}
              disabled={switchDisabled}
              aria-describedby={settings.paymentMethod ? undefined : ids.noMethod}
            />
          </div>
          {!settings.paymentMethod && (
            <p id={ids.noMethod} className="text-xs text-muted-foreground">
              {ta.noPaymentMethod}
            </p>
          )}
        </div>

        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <CountInput
            id={ids.threshold}
            name="threshold"
            label={ta.thresholdLabel}
            min={AUTO_TOP_UP_THRESHOLD_MIN}
            max={AUTO_TOP_UP_THRESHOLD_MAX}
            field={threshold}
            error={thresholdError}
            errorLabel={t.common.labels.error}
            disabled={update.isPending}
            onBlur={() => leave(threshold, ta.thresholdLabel, thresholdError)}
          />
          <CountInput
            id={ids.amount}
            name="amount"
            label={ta.amountLabel}
            min={TOP_UP_MIN_CREDITS}
            max={TOP_UP_MAX_CREDITS}
            field={amount}
            error={amountError}
            errorLabel={t.common.labels.error}
            disabled={update.isPending}
            onBlur={() => leave(amount, ta.amountLabel, amountError)}
          />
        </div>

        <div className="space-y-1 text-xs text-muted-foreground">
          {isAutoTopUpThreshold(threshold.value) && isTopUpAmount(amount.value) && (
            <p className="text-sm text-foreground">
              {format(ta.summary, {
                threshold: count(threshold.value),
                amount: count(amount.value),
                price: price(amount.value),
              })}
            </p>
          )}
          <p>{priceNote ? `${ta.onceADay} ${priceNote}` : ta.onceADay}</p>
          {settings.lastTopUpAt && (
            <p>{format(ta.lastTopUp, { date: formatPattern(new Date(settings.lastTopUpAt), 'PPp') })}</p>
          )}
        </div>

        <Button type="submit" size="sm" disabled={update.isPending}>
          {t.common.actions.save}
        </Button>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </form>
    </div>
  );
}

interface CountInputProps {
  id: string;
  name: string;
  label: string;
  min: number;
  max: number;
  field: CountField;
  error: string;
  errorLabel: string;
  disabled: boolean;
  onBlur: () => void;
}

/** A labelled whole-number field with a reserved slot for its error. */
function CountInput({ id, name, label, min, max, field, error, errorLabel, disabled, onBlur }: Readonly<CountInputProps>) {
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NumberInput
        ref={field.ref}
        id={id}
        name={name}
        required
        min={min}
        max={max}
        step={1}
        autoComplete="off"
        value={field.value}
        onValueChange={field.onValueChange}
        onBlur={onBlur}
        disabled={disabled}
        aria-invalid={field.showError}
        aria-describedby={field.showError ? errorId : undefined}
      />
      {/* The slot keeps its height, so an error appearing doesn't move what is below. */}
      <div className="min-h-5">
        {field.showError && (
          <p id={errorId} className="flex items-start gap-1.5 text-sm text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" role="img" aria-label={errorLabel} />
            <span>{error}</span>
          </p>
        )}
      </div>
    </div>
  );
}
