/**
 * Shipping: the paid orders made into picking rounds, ready to start, with what
 * was left out and why.
 */
import { useState } from 'react';
import { PackageCheck, Smartphone, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import type { Round, StashRounds } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { AppIcon } from '@/components/app-icon';
import { fill } from '@/components/weldagent/visuals/fill';
import { useStartRound, useStashRounds } from '@/hooks/queries/use-stash-assistant-queries';
import { useWeldstashWarehouses } from '@/hooks/queries/use-weldstash-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { StashTabs } from '../components/section-tabs';
import { StashListSkeleton } from '../skeletons';

/** Orders a round shows before "N more". */
const SHOWN = 3;

type Copy = ReturnType<typeof useI18n>['t']['weldstashAssistant'];

interface RoundCardProps {
  round: Round;
  onStart: () => void;
  starting: boolean;
  canStart: boolean;
  first: boolean;
}

/** Starting a round, or how far it is and opening it. */
function RoundAction({ round, onStart, starting, canStart, first }: Readonly<RoundCardProps>) {
  const { shipping } = useI18n().t.weldstashAssistant;
  if (round.status === 'proposed') {
    if (!canStart) return null;
    return (
      <Button variant={first ? 'default' : 'outline'} disabled={starting} onClick={onStart} className="pointer-coarse:min-h-12">
        {first ? <Smartphone aria-hidden="true" /> : null}
        {first ? shipping.start : shipping.startShort}
      </Button>
    );
  }
  const picked = round.status === 'picked';
  return (
    <div className="flex items-center gap-2">
      <SoftBadge tone={picked ? 'success' : 'neutral'}>{picked ? shipping.picked : shipping.picking}</SoftBadge>
      <Button asChild variant="outline">
        <Link href={picked ? '/weldstash/packing' : `/weldstash/rounds/${round.id}`}>{shipping.open}</Link>
      </Button>
    </div>
  );
}

function RoundCard({ round, onStart, starting, canStart, first }: Readonly<RoundCardProps>) {
  const copy: Copy = useI18n().t.weldstashAssistant;
  const shipping = copy.shipping;
  const { plural } = useStashFormat();
  const [open, setOpen] = useState(false);
  const orders = open ? round.orders : round.orders.slice(0, SHOWN);
  const rest = round.orders.length - SHOWN;
  const title = `${fill(shipping.round, { number: round.number })}: ${plural(round.orders.length, shipping.roundTitle)}`;
  return (
    <section aria-label={title} className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div>
          <h2 className="font-medium">
            {title} <span className="font-normal text-muted-foreground">{shipping.kind[round.kind]}</span>
          </h2>
          <p className="text-[13px] text-muted-foreground">
            {fill(shipping.roundText, { minutes: plural(round.minutes, copy.common.minutes), stops: plural(round.stops, shipping.stops) })}
            {round.assignedToName ? ` ${fill(shipping.with, { name: round.assignedToName })}` : ''}
          </p>
        </div>
        <RoundAction round={round} onStart={onStart} starting={starting} canStart={canStart} first={first} />
      </header>
      {/* A scrolling table is focusable so the keyboard can scroll it. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div role="region" aria-label={title} tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="border-b text-left text-[13px] text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-normal">{shipping.order}</th>
              <th scope="col" className="px-3 py-2 font-normal">{shipping.customer}</th>
              <th scope="col" className="px-3 py-2 font-normal">{shipping.what}</th>
              <th scope="col" className="px-3 py-2 font-normal">{shipping.carrier}</th>
              <th scope="col" className="px-4 py-2 font-normal">{shipping.box}</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => (
              <tr key={order.orderId} className="border-b last:border-b-0">
                <th scope="row" className="px-4 py-2.5 text-left font-normal tabular-nums">{order.orderNumber}</th>
                <td className="px-3 py-2.5">{[order.customerName, order.city].filter(Boolean).join(', ') || '—'}</td>
                <td className="px-3 py-2.5 text-muted-foreground">{order.items.map((item) => `${item.quantity} ${item.name}`).join(', ')}</td>
                <td className="px-3 py-2.5">{order.carrier ?? shipping.noCarrier}</td>
                <td className="px-4 py-2.5">{order.boxName ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rest > 0 ? (
        <Button variant="ghost" size="sm" className="m-1 text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? shipping.showLess : plural(rest, shipping.showMore)}
        </Button>
      ) : null}
    </section>
  );
}

function LeftOut({ orders }: Readonly<{ orders: StashRounds['leftOut'] }>) {
  const copy = useI18n().t.weldstashAssistant.shipping;
  const format = useStashFormat();
  if (orders.length === 0) return null;
  return (
    <section aria-labelledby="stash-left-out">
      <h2 id="stash-left-out" className="mb-2 flex items-center gap-2 text-sm font-medium">
        <span aria-hidden="true">
          <AppIcon icon="weldagent" className="size-4" />
        </span>
        {copy.leftOut}
      </h2>
      <ul className="divide-y rounded-2xl border bg-card text-sm">
        {orders.map((order) => {
          const reason = order.reason === 'no_stock' && order.expectedOn ? 'no_stock_date' : order.reason;
          return (
            <li key={order.orderId} className="space-y-1 px-4 py-3">
              <p className="font-medium">{[order.orderNumber, order.customerName].filter(Boolean).join(', ')}</p>
              <p className="text-[13px] text-muted-foreground">
                {fill(copy.leftOutReason[reason], { name: order.itemName ?? '—', date: order.expectedOn ? format.day(order.expectedOn) : '' })}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Shipping({ data, warehouseId, onWarehouse }: Readonly<{ data: StashRounds; warehouseId: string | undefined; onWarehouse: (id: string) => void }>) {
  const copy = useI18n().t.weldstashAssistant;
  const shipping = copy.shipping;
  const { plural } = useStashFormat();
  const router = useRouter();
  const { can } = usePermissions();
  const start = useStartRound();
  const warehouses = useWeldstashWarehouses();
  const options = warehouses.data?.data ?? [];
  const proposed = data.rounds.filter((round) => round.status === 'proposed');
  const orders = data.rounds.reduce((sum, round) => sum + round.orders.length, 0);
  const firstProposed = proposed[0]?.id;

  const startRound = (round: Round) =>
    start.mutate(
      { orderIds: round.orders.map((order) => order.orderId), warehouseId: data.warehouse?.id },
      {
        onSuccess: (walk) => router.push(`/weldstash/rounds/${walk.id}`),
        onError: (error) => toast.error(shipping.startFailed, { description: error.message }),
      },
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StashTabs
        group="shipping"
        active="toPick"
        counts={{ toPick: orders, toPack: data.toPack }}
        actions={
          <>
            {options.length > 1 ? (
              <Select value={warehouseId ?? data.warehouse?.id} onValueChange={onWarehouse}>
                <SelectTrigger aria-label={shipping.warehouse} className="h-8 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.map((warehouse) => (
                    <SelectItem key={warehouse.id} value={warehouse.id}>
                      {warehouse.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {data.toPack > 0 ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/weldstash/packing">
                  <PackageCheck aria-hidden="true" />
                  {plural(data.toPack, shipping.packOrders)}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-5 sm:px-6 xl:flex-row">
          <div className="min-w-0 flex-1 space-y-4">
            {data.rounds.length === 0 ? (
              <EmptyState icon={Truck} title={shipping.emptyTitle} description={shipping.emptyText} />
            ) : (
              <>
                <header className="space-y-1">
                  <h1 className="text-[29px] font-medium leading-tight tracking-tight">
                    {fill(plural(orders, shipping.title), { rounds: plural(data.rounds.length, copy.today.rounds) })}
                  </h1>
                  <p className="text-sm text-muted-foreground">{shipping.subtitle}</p>
                </header>
                {data.rounds.map((round) => (
                  <RoundCard
                    key={round.id}
                    round={round}
                    first={round.id === firstProposed}
                    starting={start.isPending}
                    canStart={can('picklists:create')}
                    onStart={() => startRound(round)}
                  />
                ))}
              </>
            )}
            {data.sentToday > 0 ? <p className="text-sm text-muted-foreground">{plural(data.sentToday, shipping.sentToday)}</p> : null}
          </div>
          {data.leftOut.length > 0 ? (
            <aside className="xl:w-72 xl:shrink-0">
              <LeftOut orders={data.leftOut} />
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function StashShippingPage() {
  const [warehouseId, setWarehouseId] = useState<string | undefined>(undefined);
  const query = useStashRounds(warehouseId);
  return (
    <div className="h-full min-h-0">
      <StashGate permission="picklists:read" query={query} skeleton={<StashListSkeleton />}>
        {(data) => <Shipping data={data} warehouseId={warehouseId} onWarehouse={setWarehouseId} />}
      </StashGate>
    </div>
  );
}
