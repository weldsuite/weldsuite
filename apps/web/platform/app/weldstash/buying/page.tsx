/**
 * Buying: what to order and from whom, with quantities a person can change. The
 * island asks first whether another supplier should bring a product, then
 * whether to make the draft orders. Nothing is sent to a supplier.
 */
import { useState } from 'react';
import { PackagePlus, ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import type { CreatePurchaseOrdersFromPlansResult } from '@weldsuite/app-api-client/schemas/replenishment';
import type { StashBuying } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { AssistantDock } from '@/components/app-assistant/dock';
import { fill } from '@/components/weldagent/visuals/fill';
import { LeadIsland } from '@/components/weldagent/work/lead-island';
import { useCreatePurchaseOrdersFromPlans } from '@/hooks/queries/use-replenishment-queries';
import { useChooseSupplier, useKeepSupplier, useStashBuying } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { StashTabs } from '../components/section-tabs';
import { StashListSkeleton } from '../skeletons';
import { BuyingLines, SupplierCard, lineQuantity, linesTotal, runsOutText } from './buying-table';

function CanWait({ data }: Readonly<{ data: StashBuying['canWait'] }>) {
  const copy = useI18n().t.weldstashAssistant.buying;
  const format = useStashFormat();
  const [open, setOpen] = useState(false);
  if (data.count === 0) return null;
  return (
    <section aria-label={copy.canWait} className="rounded-2xl border bg-card px-4 py-3 text-card-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">{copy.canWait}</h2>
          <p className="text-[13px] text-muted-foreground">{format.plural(data.count, copy.canWaitHint)}</p>
        </div>
        {data.soonest.length > 0 ? (
          <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {copy.showThem}
          </Button>
        ) : null}
      </div>
      {open ? (
        <ul className="mt-2 divide-y border-t text-sm">
          {data.soonest.map((entry) => (
            <li key={`${entry.item.productId}:${entry.item.variantId}`} className="flex flex-wrap justify-between gap-x-4 py-2">
              <span>{entry.item.name}</span>
              <span className="text-muted-foreground">
                {entry.orderAround
                  ? fill(copy.bringUp, { date: format.day(entry.orderAround) })
                  : entry.runsOutOn
                    ? `${copy.runsOut}: ${runsOutText(entry.runsOutOn, copy, format)}`
                    : copy.looksFine}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Made({ result }: Readonly<{ result: CreatePurchaseOrdersFromPlansResult }>) {
  const copy = useI18n().t.weldstashAssistant.buying;
  const { plural } = useStashFormat();
  return (
    <div role="status" className="rounded-2xl border bg-agent-soft px-4 py-3 text-sm">
      <p className="font-medium">{plural(result.purchaseOrders.length, copy.made)}</p>
      <p className="text-muted-foreground">
        {copy.madeText}
        {result.skipped.length > 0 ? ` ${plural(result.skipped.length, copy.skipped)}` : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {result.purchaseOrders.map((order) => (
          <Button key={order.id} asChild variant="outline" size="sm">
            <Link href={`/weldstash/purchase-orders/${order.id}`}>{fill(copy.open, { number: order.poNumber })}</Link>
          </Button>
        ))}
      </div>
    </div>
  );
}

function Buying({ data }: Readonly<{ data: StashBuying }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.buying;
  const format = useStashFormat();
  const { can } = usePermissions();
  const canOrder = can('purchase_orders:create');
  const canChoose = can('inventory:update');
  const create = useCreatePurchaseOrdersFromPlans();
  const choose = useChooseSupplier();
  const keep = useKeepSupplier();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [focused, setFocused] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [result, setResult] = useState<CreatePurchaseOrdersFromPlansResult | null>(null);

  const lines = data.suppliers.flatMap((supplier) => supplier.lines);
  const current = lines.find((line) => line.planId === focused) ?? lines[0];
  const setQuantity = (planId: string, quantity: number) => setQuantities((map) => ({ ...map, [planId]: quantity }));

  const make = () =>
    create.mutate(
      {
        planIds: lines.map((line) => line.planId),
        quantities: Object.fromEntries(lines.map((line) => [line.planId, lineQuantity(line, quantities)])),
      },
      {
        onSuccess: (made) => {
          setResult(made);
          setQuantities({});
        },
        onError: (error) => toast.error(t.weldstashAssistant.common.failed, { description: error.message }),
      },
    );

  const onSay = (text: string) => {
    const number = /\d+/.exec(text);
    if (!number || !current) {
      setSaid(copy.sayNoNumber);
      return;
    }
    const quantity = Math.max(1, Number(number[0]));
    setQuantity(current.planId, quantity);
    setSaid(`${current.item.name}. ${fill(copy.saySaid, { count: format.number(quantity) })}`);
  };

  const failed = (error: Error) => toast.error(t.weldstashAssistant.common.failed, { description: error.message });
  const choice = canChoose ? data.choice : null;
  // A total only means something in one currency.
  const currencies = new Set(data.suppliers.map((supplier) => supplier.currency));
  const total = linesTotal(lines, quantities);
  const orders = data.suppliers.length;

  const tabs = <StashTabs group="buying" active="toOrder" />;
  if (!data.enabled || data.plannedAt === null || (lines.length === 0 && data.withoutSupplier.length === 0 && data.canWait.count === 0 && !result)) {
    const off = !data.enabled;
    const unplanned = !off && data.plannedAt === null;
    return (
      <div className="flex h-full flex-col">
        {tabs}
        <EmptyState
          className="m-6"
          icon={ShoppingCart}
          title={off ? copy.offTitle : unplanned ? copy.noPlanTitle : copy.emptyTitle}
          description={off ? copy.offText : unplanned ? copy.noPlanText : copy.emptyText}
          action={
            off && can('inventory:manage') ? (
              <Button asChild>
                <Link href="/settings/apps/weldstash">{copy.offAction}</Link>
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {tabs}
      <div className="min-h-0 flex-1 overflow-y-auto scroll-pb-72 pb-72">
        <div className="mx-auto w-full max-w-5xl space-y-4 px-4 pt-5 sm:px-6">
          {result ? <Made result={result} /> : null}
          {data.suppliers.map((supplier) => (
            <SupplierCard
              key={supplier.supplierId}
              supplier={supplier}
              quantities={quantities}
              onQuantity={setQuantity}
              onFocusLine={setFocused}
              editable={canOrder}
            />
          ))}
          {data.withoutSupplier.length > 0 ? (
            <section aria-label={copy.withoutSupplier} className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                <div>
                  <h2 className="font-medium">{copy.withoutSupplier}</h2>
                  <p className="text-[13px] text-muted-foreground">{copy.withoutSupplierHint}</p>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link href="/weldstash/suppliers">
                    <PackagePlus aria-hidden="true" />
                    {copy.addSupplier}
                  </Link>
                </Button>
              </header>
              <BuyingLines lines={data.withoutSupplier} currency={null} quantities={{}} onQuantity={() => {}} onFocusLine={() => {}} editable={false} caption={copy.withoutSupplier} />
            </section>
          ) : null}
          <CanWait data={data.canWait} />
          <p className="text-right">
            <Link href="/weldstash/replenishment" className="text-sm underline underline-offset-4">
              {copy.orderSomethingElse}
            </Link>
          </p>
        </div>
      </div>
      {choice ? (
        <AssistantDock>
          <LeadIsland
            foldOnPhone
            headline={fill(copy.choiceTitle, { name: choice.item.name, supplier: choice.other.supplierName })}
            detail={[
              choice.reason === 'cheaper' && choice.current.unitCost !== null && choice.other.unitCost !== null
                ? fill(choice.other.minOrderQty ? copy.cheaper : copy.cheaperNoMin, {
                    supplier: choice.other.supplierName,
                    amount: format.money(choice.current.unitCost - choice.other.unitCost, choice.other.currency),
                    days: format.number(choice.other.days),
                    min: format.number(choice.other.minOrderQty ?? 0),
                  })
                : fill(copy.sooner, { supplier: choice.other.supplierName, days: format.number(choice.other.days) }),
              choice.other.soldOutDays > 0 ? format.plural(choice.other.soldOutDays, copy.soldOutFor) : '',
            ]
              .filter(Boolean)
              .join(' ')}
            busy={choose.isPending || keep.isPending}
            actions={[
              {
                label: fill(copy.useOther, { supplier: choice.other.supplierName }),
                onSelect: () => choose.mutate({ planId: choice.planId, productSupplierId: choice.other.productSupplierId }, { onError: failed }),
              },
              {
                label: fill(copy.keep, { supplier: choice.current.supplierName }),
                plain: true,
                onSelect: () => keep.mutate({ planId: choice.planId }, { onError: failed }),
              },
            ]}
          />
        </AssistantDock>
      ) : canOrder && lines.length > 0 ? (
        <AssistantDock>
          <LeadIsland
            foldOnPhone
            headline={
              currencies.size === 1
                ? fill(format.plural(orders, copy.islandReady), { count: orders, total: format.money(total, [...currencies][0]!) })
                : format.plural(orders, copy.make)
            }
            detail={copy.islandReadyText}
            busy={create.isPending}
            actions={[{ label: fill(format.plural(orders, copy.make), { count: orders }), onSelect: make }]}
            onSay={onSay}
            sayPlaceholder={copy.say}
          >
            <p role="status" className="text-sm text-muted-foreground">
              {create.isPending ? copy.making : (said ?? copy.sayHint)}
            </p>
          </LeadIsland>
        </AssistantDock>
      ) : null}
    </div>
  );
}

export default function StashBuyingPage() {
  const query = useStashBuying();
  return (
    <div className="h-full min-h-0">
      <StashGate permission="purchase_orders:read" query={query} skeleton={<StashListSkeleton />}>
        {(data) => <Buying data={data} />}
      </StashGate>
    </div>
  );
}
