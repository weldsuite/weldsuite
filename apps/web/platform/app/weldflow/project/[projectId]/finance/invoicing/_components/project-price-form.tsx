import { useEffect, useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { useSetProjectPrice } from '@/hooks/queries/use-weldbooks-time-billing-queries';
import { useI18n } from '@/lib/i18n/provider';
import { decimalText, fieldText } from '../_lib/installments';

/** The fixed price percentages are of. Empty clears it. */
export function ProjectPriceForm({ projectId, price, currency }: Readonly<{ projectId: string; price: string | null; currency: string }>) {
  const { t } = useI18n();
  const copy = t.flowFinance.installments;
  const id = useId();
  const save = useSetProjectPrice(projectId);
  const [text, setText] = useState(fieldText(price));
  const [done, setDone] = useState(false);
  useEffect(() => setText(fieldText(price)), [price]);

  const typed = text.trim();
  const value = decimalText(text);
  const invalid = typed !== '' && value === null;
  const unchanged = typed === fieldText(price);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setDone(true);
    if (invalid) return;
    save.mutate(typed === '' ? null : value, {
      onSuccess: () => toast.success(copy.priceSaved),
      onError: () => toast.error(copy.priceSaveFailed),
    });
  };

  return (
    <form noValidate onSubmit={submit} className="space-y-2">
      <Label htmlFor={`${id}-price`} className="text-[13px]">{copy.price.replace('{currency}', currency)}</Label>
      <div className="flex max-w-sm items-center gap-2">
        <Input
          id={`${id}-price`}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => setDone(true)}
          aria-invalid={done && invalid}
          aria-describedby={done && invalid ? `${id}-hint ${id}-error` : `${id}-hint`}
        />
        <Button type="submit" variant="outline" disabled={save.isPending || unchanged}>
          {copy.savePrice}
        </Button>
      </div>
      {done && invalid ? <p id={`${id}-error`} className="text-xs text-destructive">{copy.priceInvalid}</p> : null}
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{copy.priceHint}</p>
    </form>
  );
}
