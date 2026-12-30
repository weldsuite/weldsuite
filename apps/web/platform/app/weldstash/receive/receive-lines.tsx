/** What came in, line by line, ready to receive. Money and stock only move on the press. */
import { useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import type { ReadSlip } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useReceivePurchaseOrder } from '@/hooks/queries/use-purchasing-queries';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationsType } from '@/lib/i18n/types';
import { Link } from '@/lib/router';
import { useStashFormat, type StashFormat } from '../assistant/format';
import { ItemThumb } from '../assistant/item-thumb';
import { newIdempotencyKey } from '../purchase-orders/lib/receive';

export interface ReceiveLine {
  lineId: string;
  name: string;
  imageUrl: string | null;
  /** Still to come on the order. */
  expected: number;
  /** What the slip says; `null`: not on it; `undefined`: counted by hand. */
  onSlip?: number | null;
  locationCode: string | null;
}

/** What a line starts with: what the slip says (never more than is still to come), or all of it when counting by hand. */
export function startQuantity(line: ReceiveLine): number {
  if (line.onSlip === undefined) return line.expected;
  return Math.min(line.onSlip ?? 0, line.expected);
}

type PluralForms = Parameters<StashFormat['plural']>[1];

/** How many too few or too many, or that it is as it should be. */
function differenceText(difference: number, texts: { less: PluralForms; more: PluralForms; same: string }, format: StashFormat): string {
  if (difference < 0) return format.plural(-difference, texts.less);
  return difference > 0 ? format.plural(difference, texts.more) : texts.same;
}

/** The slip against the order for one line; nothing when it is counted by hand. */
function slipNote(line: ReceiveLine, copy: TranslationsType['weldstashAssistant']['receive'], format: StashFormat): string | null {
  if (line.onSlip === undefined) return null;
  if (line.onSlip === null) return copy.notOnSlip;
  return differenceText(line.onSlip - line.expected, { less: copy.fewer, more: copy.more, same: copy.asOrdered }, format);
}

export function ReceiveLines({
  orderId,
  lines,
  unknown = [],
}: Readonly<{ orderId: string; lines: readonly ReceiveLine[]; unknown?: ReadSlip['unknown'] }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.receive;
  const format = useStashFormat();
  const { can } = usePermissions();
  const receive = useReceivePurchaseOrder();
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [received, setReceived] = useState(false);
  // One key per submit: a retry of the same numbers posts nothing twice.
  const key = useRef(newIdempotencyKey());

  const quantity = (line: ReceiveLine) => edits[line.lineId] ?? startQuantity(line);
  const total = lines.reduce((sum, line) => sum + quantity(line), 0);
  const ordered = lines.reduce((sum, line) => sum + line.expected, 0);
  const slip = lines.reduce((sum, line) => sum + (line.onSlip ?? 0), 0);
  const fromSlip = lines.some((line) => line.onSlip !== undefined);
  const counted = fromSlip ? slip : total;
  const difference = counted - ordered;
  const headline = differenceText(difference, { less: copy.missing, more: copy.extra, same: copy.allThere }, format);

  const submit = () =>
    receive.mutate(
      {
        id: orderId,
        data: {
          idempotencyKey: key.current,
          lines: lines.filter((line) => quantity(line) > 0).map((line) => ({ itemId: line.lineId, quantity: quantity(line) })),
        },
      },
      {
        onSuccess: () => {
          setReceived(true);
          toast.success(copy.received);
        },
        onError: (error) => toast.error(copy.receiveFailed, { description: error.message }),
      },
    );

  if (received) {
    return (
      <div role="status" className="space-y-3 rounded-2xl border bg-agent-soft p-5 text-center">
        <CheckCircle2 className="mx-auto size-8 text-agent-ink" aria-hidden="true" />
        <p className="font-medium">{copy.received}</p>
        <Button asChild variant="outline">
          <Link href={`/weldstash/purchase-orders/${orderId}`}>{t.weldstashAssistant.stock.goToOrder}</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-xl font-medium">{headline}</h2>
        {fromSlip ? <p className="text-sm text-muted-foreground">{fill(copy.summary, { ordered: format.number(ordered), received: format.number(slip) })}</p> : null}
      </div>
      <ul className="divide-y rounded-2xl border bg-card text-card-foreground">
        {lines.map((line) => {
          const note = slipNote(line, copy, format);
          return (
            <li key={line.lineId} className="flex items-center gap-3 px-4 py-3">
              <ItemThumb url={line.imageUrl} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{line.name}</p>
                <p className="text-[13px] text-muted-foreground">
                  {[note, line.locationCode ? fill(copy.putIn, { codes: line.locationCode }) : null].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={line.expected}
                step={1}
                aria-label={fill(copy.quantityFor, { name: line.name })}
                value={quantity(line)}
                onChange={(event) => {
                  key.current = newIdempotencyKey();
                  const value = Math.trunc(Number(event.target.value) || 0);
                  setEdits((map) => ({ ...map, [line.lineId]: Math.max(0, Math.min(value, line.expected)) }));
                }}
                className="h-11 w-20 text-right text-base tabular-nums"
              />
            </li>
          );
        })}
      </ul>
      {unknown.length > 0 ? (
        <section aria-label={copy.unknownTitle} className="rounded-2xl border p-4 text-sm">
          <h3 className="font-medium">{copy.unknownTitle}</h3>
          <ul className="mt-1 text-muted-foreground">
            {unknown.map((entry, index) => (
              <li key={`${entry.text}:${index}`}>
                {entry.quantity === null ? entry.text : `${format.number(entry.quantity)} ${entry.text}`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {can('purchase_orders:update') ? (
        <>
          <Button className="h-14 w-full text-base" disabled={total === 0 || receive.isPending} onClick={submit}>
            {format.plural(total, copy.receive)}
          </Button>
          {total > 0 && total < ordered ? <p className="text-center text-sm text-muted-foreground">{format.plural(ordered - total, copy.receiveRest)}</p> : null}
        </>
      ) : null}
    </div>
  );
}
