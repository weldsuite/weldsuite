/** One supplier's suggested order, with a quantity a person can change. Also the lines without a supplier. */
import { useState } from 'react';
import { Input } from '@weldsuite/ui/components/input';
import type { BuyingLine, BuyingSupplier } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useI18n } from '@/lib/i18n/provider';
import { useStashFormat, type StashFormat } from '../assistant/format';
import { ItemThumb } from '../assistant/item-thumb';

type Copy = ReturnType<typeof useI18n>['t']['weldstashAssistant']['buying'];

export function lineQuantity(line: BuyingLine, quantities: Readonly<Record<string, number>>): number {
  return quantities[line.planId] ?? line.quantity;
}

export function linesTotal(lines: readonly BuyingLine[], quantities: Readonly<Record<string, number>>): number {
  return lines.reduce((sum, line) => sum + lineQuantity(line, quantities) * (line.unitCost ?? 0), 0);
}

/** The reasons as one line of text: `Sold out for 6 days, enough for 45 days`. */
function whyText(line: BuyingLine, copy: Copy, format: StashFormat): string {
  const text = why(line, copy, format).join(', ');
  return text.charAt(0).toLocaleUpperCase(format.locale) + text.slice(1);
}

function why(line: BuyingLine, copy: Copy, format: StashFormat): string[] {
  const parts: string[] = [];
  if (line.gapDays !== null && line.gapDays > 0) parts.push(format.plural(line.gapDays, copy.arrivesLate));
  else if (line.gapDays !== null && line.gapDays < 0) parts.push(format.plural(-line.gapDays, copy.arrivesBefore));
  else parts.push(fill(copy.arrives, { date: format.day(line.arrivesOn) }));
  if (line.enoughForDays !== null) parts.push(format.plural(line.enoughForDays, copy.enough));
  if (line.orderMultiple && line.orderMultiple > 1) parts.push(fill(copy.multiple, { count: format.number(line.orderMultiple) }));
  if (line.minOrderQty && line.minOrderQty > 1) parts.push(fill(copy.minQty, { count: format.number(line.minOrderQty) }));
  return parts;
}

export function runsOutText(runsOutOn: string | null, copy: Copy, format: StashFormat): string {
  if (runsOutOn === null) return copy.noRunOut;
  return runsOutOn <= new Date().toLocaleDateString('en-CA') ? copy.soldOut : format.day(runsOutOn);
}

/** A whole quantity of 1 or more. The field may be empty while someone types a new one. */
function QuantityInput({
  label,
  value,
  disabled,
  onFocus,
  onChange,
}: Readonly<{ label: string; value: number; disabled: boolean; onFocus: () => void; onChange: (value: number) => void }>) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      type="number"
      inputMode="numeric"
      min={1}
      step={1}
      disabled={disabled}
      aria-label={label}
      value={text ?? value}
      onFocus={onFocus}
      onChange={(event) => {
        setText(event.target.value);
        const next = Math.trunc(Number(event.target.value));
        if (next >= 1) onChange(next);
      }}
      onBlur={() => setText(null)}
      className="h-8 w-24 text-right tabular-nums pointer-coarse:min-h-11"
    />
  );
}

export function BuyingLines({
  lines,
  currency,
  quantities,
  onQuantity,
  onFocusLine,
  editable,
  caption,
}: Readonly<{
  lines: readonly BuyingLine[];
  /** `null`: no supplier, so no price to total. */
  currency: string | null;
  quantities: Readonly<Record<string, number>>;
  onQuantity: (planId: string, quantity: number) => void;
  onFocusLine: (planId: string) => void;
  editable: boolean;
  caption: string;
}>) {
  const copy = useI18n().t.weldstashAssistant.buying;
  const format = useStashFormat();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="max-md:sr-only">
          <tr className="whitespace-nowrap border-b text-left text-[13px] text-muted-foreground">
            <th scope="col" className="px-4 py-2 font-normal">{copy.product}</th>
            <th scope="col" className="px-3 py-2 text-right font-normal">{copy.inStock}</th>
            <th scope="col" className="px-3 py-2 text-right font-normal">{copy.perDay}</th>
            <th scope="col" className="px-3 py-2 font-normal">{copy.runsOut}</th>
            <th scope="col" className="px-3 py-2 font-normal">{copy.order}</th>
            <th scope="col" className="px-3 py-2 text-right font-normal">{copy.cost}</th>
            <th scope="col" className="px-4 py-2 font-normal">{copy.why}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const quantity = lineQuantity(line, quantities);
            return (
              <tr key={line.planId} className="border-b last:border-b-0 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:px-4 max-md:py-3">
                <th scope="row" className="px-4 py-2.5 text-left font-normal max-md:w-full max-md:p-0">
                  <span className="flex items-center gap-3">
                    <ItemThumb url={line.item.imageUrl} />
                    <span className="min-w-0">
                      <span className="block font-medium">{line.item.name}</span>
                      {line.item.sku ? <span className="block text-[13px] text-muted-foreground">{line.item.sku}</span> : null}
                    </span>
                  </span>
                </th>
                <td className="px-3 py-2.5 text-right tabular-nums max-md:p-0">
                  <span className="text-muted-foreground md:hidden">{copy.inStock} </span>
                  {format.number(line.onHand)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums max-md:p-0">
                  <span className="text-muted-foreground md:hidden">{copy.perDay} </span>
                  {format.number(line.perDay)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 max-md:p-0">
                  <span className="text-muted-foreground md:hidden">{copy.runsOut} </span>
                  {runsOutText(line.runsOutOn, copy, format)}
                </td>
                <td className="px-3 py-2.5 max-md:p-0">
                  <QuantityInput
                    label={fill(copy.quantityFor, { name: line.item.name })}
                    value={quantity}
                    disabled={!editable}
                    onFocus={() => onFocusLine(line.planId)}
                    onChange={(value) => onQuantity(line.planId, value)}
                  />
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums max-md:p-0">
                  {line.unitCost === null || currency === null ? '—' : format.money(quantity * line.unitCost, currency)}
                </td>
                <td className="px-4 py-2.5 text-[13px] text-muted-foreground max-md:w-full max-md:p-0">{whyText(line, copy, format)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function SupplierCard({
  supplier,
  ...props
}: Readonly<{ supplier: BuyingSupplier } & Omit<Parameters<typeof BuyingLines>[0], 'lines' | 'currency' | 'caption'>>) {
  const copy = useI18n().t.weldstashAssistant.buying;
  const format = useStashFormat();
  const total = linesTotal(supplier.lines, props.quantities);
  const facts: string[] = [];
  if (supplier.promisedDays !== null) {
    facts.push(
      supplier.actualDays !== null && supplier.actualDays !== supplier.promisedDays
        ? fill(copy.saysTakes, { promised: format.number(supplier.promisedDays), actual: format.number(supplier.actualDays) })
        : format.plural(supplier.promisedDays, copy.delivers),
    );
  }
  if (supplier.minimumOrderValue !== null) {
    const template = total < supplier.minimumOrderValue ? copy.belowMinimum : copy.minOrder;
    facts.push(fill(template, { amount: format.money(supplier.minimumOrderValue, supplier.currency) }));
  }
  return (
    <section aria-label={supplier.name} className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-3">
        <div>
          <h2 className="font-medium">{supplier.name}</h2>
          {facts.length > 0 ? <p className="text-[13px] text-muted-foreground">{facts.join(' · ')}</p> : null}
        </div>
        <p className="text-sm tabular-nums">{fill(copy.total, { total: format.money(total, supplier.currency) })}</p>
      </header>
      <BuyingLines lines={supplier.lines} currency={supplier.currency} caption={supplier.name} {...props} />
    </section>
  );
}
