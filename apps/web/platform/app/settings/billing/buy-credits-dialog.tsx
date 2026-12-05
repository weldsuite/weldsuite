import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { ToggleGroup, ToggleGroupItem } from '@weldsuite/ui/components/toggle-group';
import {
  TOP_UP_MAX_CREDITS,
  TOP_UP_MIN_CREDITS,
  TOP_UP_PRESETS,
  isTopUpAmount,
  topUpPriceCents,
} from '@weldsuite/app-api-client/schemas/credits';
import { getLocale } from '@weldsuite/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { formatBillingAmount } from './billing-details';

interface BuyCreditsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  balance: number;
  /** A checkout is being started: the form can't be sent again. */
  pending: boolean;
  /** Buy `amount` credits: goes to the hosted checkout. */
  onBuy: (amount: number) => void;
  /** A line under the price (excl. VAT with plan billing on Mollie). */
  priceNote?: string;
}

/**
 * Buy any amount of credits, a cent each (ADR BILL-016), with presets as
 * shortcuts into the amount; buying goes to Mollie's hosted checkout.
 */
export function BuyCreditsDialog({ open, onOpenChange, ...form }: Readonly<BuyCreditsDialogProps>) {
  const { t } = useI18n();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* No dialog description: the amount field carries its own hint. */}
      <DialogContent className="sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t.settings.billing.creditsWallet.buyCredits}</DialogTitle>
        </DialogHeader>
        {/* Inside the content, so a dialog opened again starts over. */}
        <TopUpForm {...form} />
      </DialogContent>
    </Dialog>
  );
}

/** How long an error found on leaving the field waits before it is read out. */
const ANNOUNCE_DELAY_MS = 500;

function TopUpForm({
  balance,
  pending,
  onBuy,
  priceNote,
}: Readonly<Omit<BuyCreditsDialogProps, 'open' | 'onOpenChange'>>) {
  const { t, language, format } = useI18n();
  const ts = t.settings.billing.creditsWallet;
  const id = useId();
  const ids = {
    amountId: `${id}-amount`,
    labelId: `${id}-label`,
    hintId: `${id}-hint`,
    errorId: `${id}-error`,
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [amount, setAmount] = useState<number | undefined>(TOP_UP_PRESETS[0]);
  const [edited, setEdited] = useState(false);
  const [showError, setShowError] = useState(false);
  // One polite live region inside the dialog: a modal hides everything outside it.
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => () => clearTimeout(announceTimer.current), []);

  const intlLocale = getIntlLocale(getLocale());
  const count = (credits: number) => credits.toLocaleString(intlLocale);
  const price = (credits: number) => formatBillingAmount(topUpPriceCents(credits), 'EUR', language);
  const valid = isTopUpAmount(amount);
  const range = { min: count(TOP_UP_MIN_CREDITS), max: count(TOP_UP_MAX_CREDITS) };
  const errorText = format(ts.amountError, range);
  const preset = valid && (TOP_UP_PRESETS as readonly number[]).includes(amount) ? String(amount) : '';

  const clearError = () => {
    setShowError(false);
    clearTimeout(announceTimer.current);
    setAnnouncement('');
  };

  // Errors show once the field is left after an edit, or the form is sent,
  // and go as soon as the amount is fixed: never while typing.
  const handleChange = (value: number | undefined) => {
    setAmount(value);
    setEdited(true);
    if (showError && isTopUpAmount(value)) clearError();
  };

  const handleBlur = () => {
    if (!edited || valid || showError) return;
    setShowError(true);
    clearTimeout(announceTimer.current);
    // After the screen reader has read whatever took focus next.
    announceTimer.current = setTimeout(() => setAnnouncement(`${ts.amountLabel}: ${errorText}`), ANNOUNCE_DELAY_MS);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (!isTopUpAmount(amount)) {
      setShowError(true);
      // Focus reads the field and its error out.
      inputRef.current?.focus();
      return;
    }
    onBuy(amount);
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-5 py-2">
      <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-4 py-3">
        <span className="text-sm text-muted-foreground">{ts.currentBalance}</span>
        <span className="text-sm font-semibold">
          {count(balance)} {ts.creditsUnit}
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <Label id={ids.labelId} htmlFor={ids.amountId}>
          {ts.amountLabel}
        </Label>
        {/* Above the field, so an on-screen keyboard doesn't cover it. */}
        <p id={ids.hintId} className="text-xs text-muted-foreground">
          {format(ts.amountHint, { ...range, price: price(1) })}
        </p>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-labelledby={ids.labelId}
          value={preset}
          onValueChange={(value) => {
            if (!value) return;
            setAmount(Number(value));
            clearError();
          }}
          disabled={pending}
          className="w-full"
        >
          {TOP_UP_PRESETS.map((credits) => (
            <ToggleGroupItem
              key={credits}
              value={String(credits)}
              // The chosen preset needs more than a light fill to stand out.
              className="h-auto flex-col gap-0.5 py-2 data-[state=on]:ring-2 data-[state=on]:ring-primary data-[state=on]:ring-inset"
            >
              <span className="font-semibold">{count(credits)}</span>
              <span className="text-xs font-normal text-muted-foreground">{price(credits)}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <NumberInput
          ref={inputRef}
          id={ids.amountId}
          name="amount"
          required
          min={TOP_UP_MIN_CREDITS}
          max={TOP_UP_MAX_CREDITS}
          step={1}
          autoComplete="off"
          enterKeyHint="go"
          value={amount}
          onValueChange={handleChange}
          onBlur={handleBlur}
          disabled={pending}
          aria-invalid={showError}
          aria-describedby={showError ? `${ids.hintId} ${ids.errorId}` : ids.hintId}
        />
        {/* The slot keeps its height, so an error appearing as the field is left doesn't move the button being clicked. */}
        <div className="min-h-5">
          {showError && (
            <p id={ids.errorId} className="flex items-start gap-1.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" role="img" aria-label={t.common.labels.error} />
              <span>{errorText}</span>
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{ts.price}</span>
          <span className="font-semibold">{valid ? price(amount) : '–'}</span>
        </div>
        {priceNote && <p className="text-xs text-muted-foreground">{priceNote}</p>}
      </div>

      <div className="space-y-2">
        <Button type="submit" className="w-full" disabled={pending}>
          {valid ? format(ts.buyAmount, { credits: count(amount), price: price(amount) }) : ts.buyCredits}
        </Button>
        {/* Live regions are in the page before their text changes, or it isn't read reliably. */}
        <output className="block min-h-4 text-center text-xs text-muted-foreground">
          {pending ? ts.redirecting : ''}
        </output>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>
    </form>
  );
}
