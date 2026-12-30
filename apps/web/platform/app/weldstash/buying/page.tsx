/**
 * Buying: what to order and from whom, with quantities a person can change. The
 * island asks first whether another supplier should bring a product, then
 * whether to make the draft orders. Nothing is sent to a supplier.
 */
import { useState, type ComponentProps } from 'react';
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
import type { TranslationsType } from '@/lib/i18n/types';
import { Link } from '@/lib/router';
import { useStashFormat, type StashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { StashTabs } from '../components/section-tabs';
import { quantityIn } from '../lib/numbers';
import { StashListSkeleton } from '../skeletons';
import { BuyingLines, SupplierCard, lineQuantity, linesTotal, runsOutText } from './buying-table';

type Copy = TranslationsType['weldstashAssistant']['buying'];

/** Until when a product can wait. */
function waitText(entry: StashBuying['canWait']['soonest'][number], copy: Copy, format: StashFormat): string {
  if (entry.orderAround) return fill(copy.bringUp, { date: format.day(entry.orderAround) });
  return entry.runsOutOn ? `${copy.runsOut}: ${runsOutText(entry.runsOutOn, copy, format)}` : copy.looksFine;
}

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
              <span className="text-muted-foreground">{waitText(entry, copy, format)}</span>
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

/** Why there is nothing to order: it is off, nothing was planned yet, or all is well. */
function NothingToOrder({ data }: Readonly<{ data: StashBuying }>) {
  const copy = useI18n().t.weldstashAssistant.buying;
  const { can } = usePermissions();
  let title = copy.emptyTitle;
  let description = copy.emptyText;
  if (!data.enabled) {
    title = copy.offTitle;
    description = copy.offText;
  } else if (data.plannedAt === null) {
    title = copy.noPlanTitle;
    description = copy.noPlanText;
  }
  return (
    <EmptyState
      className="m-6"
      icon={ShoppingCart}
      title={title}
      description={description}
      action={
        !data.enabled && can('inventory:manage') ? (
          <Button asChild>
            <Link href="/settings/apps/weldstash">{copy.offAction}</Link>
          </Button>
        ) : undefined
      }
    />
  );
}

/** Products that run out and that nobody supplies. */
function WithoutSupplier({ lines }: Readonly<{ lines: StashBuying['withoutSupplier'] }>) {
  const copy = useI18n().t.weldstashAssistant.buying;
  return (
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
      <BuyingLines lines={lines} currency={null} quantities={{}} onQuantity={() => {}} onFocusLine={() => {}} editable={false} caption={copy.withoutSupplier} />
    </section>
  );
}

/** Why another supplier is better for a product: cheaper or sooner. */
function whyOther({ reason, current, other }: NonNullable<StashBuying['choice']>, copy: Copy, format: StashFormat): string {
  if (reason === 'cheaper' && current.unitCost !== null && other.unitCost !== null) {
    return fill(other.minOrderQty ? copy.cheaper : copy.cheaperNoMin, {
      supplier: other.supplierName,
      amount: format.money(current.unitCost - other.unitCost, other.currency),
      days: format.number(other.days),
      min: format.number(other.minOrderQty ?? 0),
    });
  }
  return fill(copy.sooner, { supplier: other.supplierName, days: format.number(other.days) });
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
    const quantity = quantityIn(text);
    if (quantity === null || !current) {
      setSaid(copy.sayNoNumber);
      return;
    }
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
    return (
      <div className="flex h-full flex-col">
        {tabs}
        <NothingToOrder data={data} />
      </div>
    );
  }

  // One island for both questions, so it stays where it is when the next one comes up.
  let island: ComponentProps<typeof LeadIsland> | null = null;
  if (choice) {
    island = {
      headline: fill(copy.choiceTitle, { name: choice.item.name, supplier: choice.other.supplierName }),
      detail: [whyOther(choice, copy, format), choice.other.soldOutDays > 0 ? format.plural(choice.other.soldOutDays, copy.soldOutFor) : ''].filter(Boolean).join(' '),
      busy: choose.isPending || keep.isPending,
      actions: [
        {
          label: fill(copy.useOther, { supplier: choice.other.supplierName }),
          onSelect: () => choose.mutate({ planId: choice.planId, productSupplierId: choice.other.productSupplierId }, { onError: failed }),
        },
        {
          label: fill(copy.keep, { supplier: choice.current.supplierName }),
          plain: true,
          onSelect: () => keep.mutate({ planId: choice.planId }, { onError: failed }),
        },
      ],
    };
  } else if (canOrder && lines.length > 0) {
    island = {
      headline:
        currencies.size === 1
          ? fill(format.plural(orders, copy.islandReady), { count: orders, total: format.money(total, [...currencies][0]!) })
          : format.plural(orders, copy.make),
      detail: copy.islandReadyText,
      busy: create.isPending,
      actions: [{ label: fill(format.plural(orders, copy.make), { count: orders }), onSelect: make }],
      onSay,
      sayPlaceholder: copy.say,
      children: (
        <p role="status" className="text-sm text-muted-foreground">
          {create.isPending ? copy.making : (said ?? copy.sayHint)}
        </p>
      ),
    };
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
          {data.withoutSupplier.length > 0 ? <WithoutSupplier lines={data.withoutSupplier} /> : null}
          <CanWait data={data.canWait} />
          <p className="text-right">
            <Link href="/weldstash/replenishment" className="text-sm underline underline-offset-4">
              {copy.orderSomethingElse}
            </Link>
          </p>
        </div>
      </div>
      {island ? (
        <AssistantDock>
          <LeadIsland foldOnPhone {...island} />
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
