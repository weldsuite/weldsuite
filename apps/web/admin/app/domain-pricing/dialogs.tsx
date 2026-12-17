import { useState, type FormEvent, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { customerPriceMajor, type MarkupKind } from '@/lib/domain-pricing-markup';
import { adminPricingCopy, fill } from '@/lib/i18n';
import { AMOUNT_INPUT, formatMoney, TLD_INPUT } from './format';

/**
 * The Domain Pricing page's dialogs: a margin, a renewal price, a new TLD.
 * Each form lives inside the dialog's content, which mounts when the dialog
 * opens, so its fields start from the row every time.
 */

function submitWith(handler: () => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    handler();
  };
}

function FormDialog({ open, onClose, children }: Readonly<{ open: boolean; onClose: () => void; children: ReactNode }>) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">{children}</DialogContent>
    </Dialog>
  );
}

function FormFooter({
  isMutating,
  onClose,
  submitLabel,
}: Readonly<{ isMutating: boolean; onClose: () => void; submitLabel: string }>) {
  const copy = adminPricingCopy();
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onClose} disabled={isMutating}>
        {copy.confirmCancel}
      </Button>
      <Button type="submit" disabled={isMutating}>
        {isMutating && <Loader2 className="h-4 w-4 animate-spin" />}
        {submitLabel}
      </Button>
    </DialogFooter>
  );
}

interface MarkupFormProps {
  tld: string | null;
  currency: string;
  initialKind: MarkupKind;
  initialValue: string;
  showScope: boolean;
  isMutating: boolean;
  onClose: () => void;
  onSave: (kind: MarkupKind, value: string, onlyEmpty: boolean) => void;
}

export function MarkupDialog({ open, ...form }: Readonly<MarkupFormProps & { open: boolean }>) {
  return (
    <FormDialog open={open} onClose={form.onClose}>
      <MarkupForm {...form} />
    </FormDialog>
  );
}

function MarkupForm({
  tld,
  currency,
  initialKind,
  initialValue,
  showScope,
  isMutating,
  onClose,
  onSave,
}: Readonly<MarkupFormProps>) {
  const copy = adminPricingCopy();
  const [kind, setKind] = useState<MarkupKind>(initialKind);
  const [value, setValue] = useState(initialValue);
  const [onlyEmpty, setOnlyEmpty] = useState(true);

  return (
    <form className="space-y-4" onSubmit={submitWith(() => onSave(kind, value, onlyEmpty))}>
      <DialogHeader>
        <DialogTitle>{tld ? fill(copy.markupDialogTitleTld, { tld }) : copy.markupDialogTitle}</DialogTitle>
        <DialogDescription>{copy.markupDialogDescription}</DialogDescription>
      </DialogHeader>

      <fieldset>
        <legend className="sr-only">{copy.columnMarkup}</legend>
        <RadioGroup value={kind} onValueChange={(next) => setKind(next as MarkupKind)} className="gap-2">
          {(
            [
              ['percent', copy.markupKindPercent],
              ['amount', copy.markupKindAmount],
              ['none', copy.markupKindNone],
            ] as const
          ).map(([option, label]) => (
            <div key={option} className="flex items-center gap-2">
              <RadioGroupItem value={option} id={`markup-kind-${option}`} />
              <Label htmlFor={`markup-kind-${option}`} className="font-normal">
                {label}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </fieldset>

      {kind !== 'none' && (
        <div className="space-y-2">
          <Label htmlFor="markup-value">
            {kind === 'percent' ? copy.markupPercentLabel : fill(copy.markupAmountLabel, { currency })}
          </Label>
          <Input
            id="markup-value"
            name="value"
            required
            {...AMOUNT_INPUT}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={kind === 'percent' ? '20' : '2.00'}
          />
        </div>
      )}

      {showScope && (
        <div className="flex items-start gap-2">
          <Checkbox
            id="markup-only-empty"
            checked={onlyEmpty}
            onCheckedChange={(checked) => setOnlyEmpty(checked === true)}
            className="mt-0.5"
          />
          <Label htmlFor="markup-only-empty" className="font-normal">
            {copy.markupScopeEmpty}
          </Label>
        </div>
      )}

      <FormFooter isMutating={isMutating} onClose={onClose} submitLabel={copy.markupSave} />
    </form>
  );
}

interface RenewalFormProps {
  tld: string | null;
  currency: string;
  initialValue: string;
  markup: { markupAmount: number | null; markupPercent: string | null };
  isMutating: boolean;
  onClose: () => void;
  onSave: (renewalPrice: string) => void;
}

export function RenewalDialog({ open, ...form }: Readonly<RenewalFormProps & { open: boolean }>) {
  return (
    <FormDialog open={open} onClose={form.onClose}>
      <RenewalForm {...form} />
    </FormDialog>
  );
}

function RenewalForm({ tld, currency, initialValue, markup, isMutating, onClose, onSave }: Readonly<RenewalFormProps>) {
  const copy = adminPricingCopy();
  const [value, setValue] = useState(initialValue);
  const customerPreview = customerPriceMajor(value.replace(',', '.'), markup);

  return (
    <form className="space-y-4" onSubmit={submitWith(() => onSave(value))}>
      <DialogHeader>
        <DialogTitle>{tld ? fill(copy.renewDialogTitleTld, { tld }) : copy.renewDialogTitle}</DialogTitle>
        <DialogDescription>{copy.renewDialogDescription}</DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor="renewal-price">{fill(copy.renewPriceLabel, { currency })}</Label>
        <Input
          id="renewal-price"
          name="renewalPrice"
          required
          aria-describedby="renewal-price-preview"
          {...AMOUNT_INPUT}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="12.00"
        />
        <p id="renewal-price-preview" className="min-h-4 text-xs text-muted-foreground">
          {customerPreview && fill(copy.renewCustomerPreview, { price: formatMoney(customerPreview, currency) })}
        </p>
      </div>
      <FormFooter isMutating={isMutating} onClose={onClose} submitLabel={copy.markupSave} />
    </form>
  );
}

export interface NewTldInput {
  tld: string;
  registrationPrice: string;
  renewalPrice: string;
  transferPrice: string;
}

interface CreateTldFormProps {
  currency: string;
  isMutating: boolean;
  onClose: () => void;
  onSave: (input: NewTldInput) => void;
}

export function CreateTldDialog({ open, ...form }: Readonly<CreateTldFormProps & { open: boolean }>) {
  return (
    <FormDialog open={open} onClose={form.onClose}>
      <CreateTldForm {...form} />
    </FormDialog>
  );
}

const NO_TLD: NewTldInput = { tld: '', registrationPrice: '', renewalPrice: '', transferPrice: '' };

function CreateTldForm({ currency, isMutating, onClose, onSave }: Readonly<CreateTldFormProps>) {
  const copy = adminPricingCopy();
  const [input, setInput] = useState<NewTldInput>(NO_TLD);
  const set = (field: keyof NewTldInput) => (e: { target: { value: string } }) =>
    setInput((current) => ({ ...current, [field]: e.target.value }));

  const prices = [
    { id: 'create-register', field: 'registrationPrice', label: copy.createRegisterLabel, placeholder: '10.00' },
    { id: 'create-renew', field: 'renewalPrice', label: copy.createRenewLabel, placeholder: '12.00' },
    { id: 'create-transfer', field: 'transferPrice', label: copy.createTransferLabel, placeholder: '10.00' },
  ] as const;

  return (
    <form className="space-y-4" onSubmit={submitWith(() => onSave(input))}>
      <DialogHeader>
        <DialogTitle>{copy.createDialogTitle}</DialogTitle>
        <DialogDescription>{copy.createDialogDescription}</DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <div className="space-y-2">
          <Label htmlFor="create-tld">{copy.createTldLabel}</Label>
          <Input
            id="create-tld"
            name="tld"
            required
            {...TLD_INPUT}
            value={input.tld}
            onChange={set('tld')}
            placeholder="com"
          />
        </div>
        {prices.map((price) => (
          <div key={price.id} className="space-y-2">
            <Label htmlFor={price.id}>{fill(price.label, { currency })}</Label>
            <Input
              id={price.id}
              required
              {...AMOUNT_INPUT}
              value={input[price.field]}
              onChange={set(price.field)}
              placeholder={price.placeholder}
            />
          </div>
        ))}
      </div>
      <FormFooter isMutating={isMutating} onClose={onClose} submitLabel={copy.createSave} />
    </form>
  );
}
