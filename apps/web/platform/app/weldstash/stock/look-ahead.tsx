/** One product looked ahead: the next 30 days, what is on the shelf and what happened. */
import { Link } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { ComparisonChart } from '@weldsuite/ui/components/comparison-chart';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { KpiCard } from '@weldsuite/ui/components/kpi-card';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { usePermissions } from '@weldsuite/permissions/react';
import type { StashItem, StockAhead } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useStockAhead } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useStashFormat, type StashFormat } from '../assistant/format';
import { ItemThumb } from '../assistant/item-thumb';

type Copy = ReturnType<typeof useI18n>['t']['weldstashAssistant']['stock'];

function headline(data: StockAhead, copy: Copy, format: StashFormat): string {
  if (data.runsOutOn) return fill(copy.runsOutOn, { date: format.day(data.runsOutOn) });
  return data.arrivals.length > 0 && data.runsOutWithout ? copy.withOrder : copy.fine;
}

function Body({ data }: Readonly<{ data: StockAhead }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.stock;
  const format = useStashFormat();
  const { can } = usePermissions();
  const facts = [fill(copy.sells, { count: format.number(data.perDay) })];
  if (data.runsOutWithout && data.runsOutWithout !== data.runsOutOn) {
    facts.push(fill(copy.willRunOut, { date: format.day(data.runsOutWithout) }));
  }
  const order = data.arrivals.find((arrival) => arrival.purchaseOrderId);
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h3 className="text-base font-medium">{headline(data, copy, format)}</h3>
        <p className="text-sm text-muted-foreground">{facts.join(' ')}</p>
      </div>
      {data.ahead.length > 0 ? (
        <figure>
          <figcaption className="sr-only">{copy.chartTitle}</figcaption>
          <ComparisonChart
            variant="card"
            points={data.ahead.map((day) => ({ month: day.date, value: day.expected, compareValue: day.without }))}
            label={copy.expected}
            compareLabel={copy.without}
            formatTick={format.shortDay}
            formatAxisValue={format.number}
            formatValue={format.number}
            formatPeriod={format.day}
            color="var(--agent)"
          />
          {data.arrivals.length > 0 ? (
            <ul className="mt-2 text-[13px] text-muted-foreground">
              {data.arrivals.map((arrival) => (
                <li key={`${arrival.date}:${arrival.kind}:${arrival.purchaseOrderId ?? ''}`}>
                  {fill(copy.arrivesLine, { count: format.number(arrival.quantity), date: format.day(arrival.date) })}
                  {arrival.supplierName ? ` · ${arrival.supplierName}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </figure>
      ) : null}
      <div className="grid grid-cols-3 gap-2">
        <KpiCard label={copy.onShelf} value={format.number(data.onShelf)} />
        <KpiCard label={copy.forOrders} value={format.number(data.forOrders)} />
        <KpiCard label={copy.onItsWay} value={format.number(data.onItsWay)} />
      </div>
      <section aria-label={copy.happened}>
        <h3 className="mb-2 text-base font-medium">{copy.happened}</h3>
        {data.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">{copy.nothingHappened}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {data.history.map((entry) => (
              <li key={entry.id} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3">
                <span className="text-muted-foreground">{format.day(entry.at)}</span>
                <span>
                  {fill(copy.history[entry.kind], { count: format.number(entry.quantity) })}
                  {entry.reference ? ` · ${entry.reference}` : ''}
                  {entry.userName ? ` ${fill(copy.by, { name: entry.userName })}` : ''}
                  {entry.note ? <span className="block text-[13px] text-muted-foreground">{entry.note}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="flex flex-wrap gap-2">
        {order && can('purchase_orders:read') ? (
          <Button asChild>
            <Link href={`/weldstash/purchase-orders/${order.purchaseOrderId}`}>{copy.goToOrder}</Link>
          </Button>
        ) : can('purchase_orders:read') ? (
          <Button asChild>
            <Link href="/weldstash/buying">{copy.goToBuying}</Link>
          </Button>
        ) : null}
        {can('inventory:update') ? (
          <Button asChild variant="outline">
            <Link href={`/weldstash/stock?view=bins&search=${encodeURIComponent(data.item.sku ?? data.item.name)}`}>{copy.adjust}</Link>
          </Button>
        ) : null}
        {can('products:read') ? (
          <Button asChild variant="ghost">
            <Link href="/weldstash/products">{copy.openProduct}</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function LookAhead({ item, locationCodes }: Readonly<{ item: StashItem; locationCodes: string[] }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.stock;
  const query = useStockAhead(item.productId, item.variantId);
  const sub = locationCodes.length > 0 ? fill(copy.stands, { sku: item.sku ?? '', code: locationCodes.join(', ') }) : (item.sku ?? copy.noBin);
  return (
    <div className="space-y-4 p-5">
      <div className="flex items-center gap-4">
        <ItemThumb url={item.imageUrl} className="size-13" />
        <div className="min-w-0">
          <h2 className="truncate text-lg font-medium">{item.name}</h2>
          <p className="truncate text-[13px] text-muted-foreground">{sub.replace(/^, /, '')}</p>
        </div>
      </div>
      {query.data ? (
        <Body data={query.data} />
      ) : query.isError ? (
        <ErrorState message={t.weldstashAssistant.common.loadFailed} onRetry={() => void query.refetch()} />
      ) : (
        <div className="space-y-3">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}
    </div>
  );
}
