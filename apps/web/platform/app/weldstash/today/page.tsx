/**
 * WeldStash's Today: what needs a person now, the most pressing first, with a
 * small picture of it, then what was done without one, and a field to ask.
 * The figures are on Analytics.
 */
import type { ReactNode } from 'react';
import { CheckCircle2, CircleHelp, Package, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import type { StashDone, StashToday } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { AppIcon } from '@/components/app-icon';
import { AskAgentComposer } from '@/components/app-assistant/composer';
import { ReadyList, type ReadyItem } from '@/components/home/ready-list';
import { fill } from '@/components/weldagent/visuals/fill';
import { useStashToday, useUndoStashDone } from '@/hooks/queries/use-stash-assistant-queries';
import { withCreateIntent } from '@/hooks/use-create-intent';
import { useUser } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { StashDashboardSkeleton } from '../skeletons';
import { doneWhat, doneWhy } from '../assistant/done-text';
import { useStashFormat, type StashFormat } from '../assistant/format';
import { questionText } from '../assistant/question-text';

/** Below this many days of stock a bar is drawn as urgent. */
const URGENT_DAYS = 14;
const DELIVERY_LINES = 2;

export function greetingFor(hour: number, copy: { morning: string; afternoon: string; evening: string }): string {
  if (hour < 12) return copy.morning;
  return hour < 18 ? copy.afternoon : copy.evening;
}

/** Days of stock of the first to run out: a bar each, with the number beside it. */
function DaysLeft({ products }: Readonly<{ products: NonNullable<StashToday['buying']>['soonest'] }>) {
  const { t } = useI18n();
  const { plural } = useStashFormat();
  const copy = t.weldstashAssistant.today;
  const longest = Math.max(1, ...products.map((product) => product.daysLeft));
  return (
    <ul aria-label={copy.chartLabel} className="space-y-1.5 rounded-xl border p-3 text-xs">
      {products.map((product) => (
        <li key={`${product.productId}:${product.variantId}`} className="grid grid-cols-[minmax(0,1fr)_4rem_3.5rem] items-center gap-2">
          <span className="truncate text-muted-foreground">{product.name}</span>
          <span className="h-2" aria-hidden="true">
            <span
              className={`block h-2 rounded-sm ${product.daysLeft <= URGENT_DAYS ? 'bg-agent' : 'bg-muted-foreground/30'}`}
              style={{ width: `${Math.max(4, (product.daysLeft / longest) * 100)}%` }}
            />
          </span>
          <span className="text-right tabular-nums text-muted-foreground">{plural(product.daysLeft, copy.chartDays)}</span>
        </li>
      ))}
    </ul>
  );
}

function icon(Icon: typeof Truck) {
  return (
    <span className="flex size-6 items-center justify-center">
      <Icon className="size-[18px] text-muted-foreground" />
    </span>
  );
}

function buyingItem(buying: NonNullable<StashToday['buying']>, copy: ReturnType<typeof useI18n>['t']['weldstashAssistant'], format: StashFormat): ReadyItem {
  const today = copy.today;
  const soldOut = buying.soonest.find((product) => product.daysLeft <= 0);
  const next = buying.soonest.find((product) => product.daysLeft > 0);
  const name = (soldOut && next ? next : (buying.soonest[0] ?? next))?.name ?? '';
  const text = format.plural(buying.products, today.buyText);
  const sentence = fill(text, {
    count: format.number(buying.products),
    suppliers: format.plural(buying.suppliers, copy.common.suppliers),
    total: format.money(buying.total, buying.currency),
  });
  return {
    key: 'stash:buying',
    app: 'weldstash',
    title: fill(soldOut && next ? today.buyTitle : today.buyTitleOne, { name }),
    detail: soldOut ? `${fill(today.buyTextSoldOut, { name: soldOut.name })} ${sentence}` : sentence,
    picture: buying.soonest.length > 0 ? <DaysLeft products={buying.soonest} /> : undefined,
    href: '/weldstash/buying',
    action: today.buyAction,
  };
}

function useReadyItems(data: StashToday): ReadyItem[] {
  const { t } = useI18n();
  const copy = t.weldstashAssistant;
  const today = copy.today;
  const format = useStashFormat();
  const { plural } = format;
  const items: ReadyItem[] = [];
  if (data.buying && data.buying.products > 0) items.push(buyingItem(data.buying, copy, format));
  const shipping = data.shipping;
  if (shipping && shipping.toPick > 0) {
    items.push({
      key: 'stash:pick',
      app: 'weldstash',
      icon: icon(Truck),
      title: plural(shipping.toPick, today.pickTitle),
      source: fill(today.pickText, {
        rounds: plural(shipping.rounds, today.rounds),
        minutes: plural(shipping.minutes, copy.common.minutes),
      }),
      href: '/weldstash/shipping',
      action: today.pickAction,
    });
  }
  if (shipping && shipping.toPack > 0) {
    items.push({
      key: 'stash:pack',
      app: 'weldstash',
      icon: icon(Package),
      title: plural(shipping.toPack, today.packTitle),
      source: today.packText,
      href: '/weldstash/packing',
      action: today.packAction,
    });
  }
  const questions = data.questions;
  if (questions && questions.count > 0) {
    items.push({
      key: 'stash:questions',
      app: 'weldstash',
      icon: icon(CircleHelp),
      title: plural(questions.count, today.questionsTitle),
      source: questions.first
        ? fill(today.questionsFirst, { text: questionText(questions.first, copy.questions, format).title })
        : undefined,
      href: '/weldstash/questions',
      action: plural(questions.count, today.questionsAction),
    });
  }
  const isoToday = new Date().toLocaleDateString('en-CA');
  for (const delivery of data.deliveries) {
    const lines = delivery.lines.slice(0, DELIVERY_LINES).map((line) => `${format.number(line.quantity)} ${line.name}`);
    const rest = delivery.lines.length - DELIVERY_LINES;
    if (rest > 0) lines.push(plural(rest, today.deliveryMore));
    const name = delivery.supplierName ?? today.deliveryNoName;
    items.push({
      key: `stash:delivery:${delivery.id}`,
      app: 'weldstash',
      icon: icon(Package),
      title:
        delivery.expectedDate >= isoToday
          ? fill(today.deliveryToday, { name })
          : fill(today.deliveryLate, { name, date: format.day(delivery.expectedDate) }),
      source: fill(today.deliveryText, { items: lines.join(', ') || plural(delivery.units, copy.common.units), number: delivery.poNumber }),
      href: `/weldstash/receive?order=${delivery.id}`,
      action: today.receiveAction,
    });
  }
  return items;
}

function DoneSection({ done, canUndo }: Readonly<{ done: StashToday['done']; canUndo: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant;
  const { plural } = useStashFormat();
  const undo = useUndoStashDone();
  if (!done) return null;
  const takeBack = (item: StashDone) =>
    undo.mutate(item.id, {
      onSuccess: () => toast.success(copy.done.undoneToast),
      onError: (error) => toast.error(copy.done.undoFailed, { description: error.message }),
    });
  return (
    <section aria-labelledby="stash-done" className="mb-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="stash-done" className="flex items-center gap-2 text-sm font-medium">
          <span aria-hidden="true">
            <AppIcon icon="weldagent" className="size-4" />
          </span>
          {copy.today.doneTitle}
        </h2>
        {done.latest.length > 0 ? (
          <Link href="/weldstash/done" className="text-sm underline underline-offset-4">
            {copy.today.doneSeeAll}
          </Link>
        ) : null}
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
        <p className="px-5 py-3 text-[15px] font-medium leading-snug">
          {done.count > 0 ? plural(done.count, copy.today.doneCount) : copy.today.doneNone}
        </p>
        {done.latest.length > 0 ? (
          <ul className="border-t">
            {done.latest.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-3 pl-5 pr-3 first:border-t-0">
                <CheckCircle2 className="size-4 shrink-0 text-agent-ink" aria-hidden="true" />
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm">{doneWhat(item, copy.done)}</p>
                  <p className="text-[13px] text-muted-foreground">{doneWhy(item, copy.done)}</p>
                </div>
                {item.undone ? <span className="text-sm text-muted-foreground">{copy.done.undone}</span> : null}
                {item.canUndo && !item.undone && canUndo ? (
                  <Button variant="ghost" size="sm" disabled={undo.isPending} aria-label={fill(copy.done.undoFor, { what: doneWhat(item, copy.done) })} onClick={() => takeBack(item)}>
                    {copy.done.undo}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

function TodayBody({ data }: Readonly<{ data: StashToday }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.today;
  const { can } = usePermissions();
  const items = useReadyItems(data);
  if (data.empty) {
    return (
      <EmptyState
        icon={Package}
        title={copy.emptyTitle}
        description={copy.emptyText}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {can('warehouses:create') ? (
              <Button asChild>
                <Link href={withCreateIntent('/weldstash/warehouses')}>{copy.addWarehouse}</Link>
              </Button>
            ) : null}
            {can('products:create') ? (
              <Button asChild variant="outline">
                <Link href={withCreateIntent('/weldstash/products')}>{copy.addProduct}</Link>
              </Button>
            ) : null}
          </div>
        }
      />
    );
  }
  return (
    <>
      {items.length > 0 ? (
        <ReadyList items={items} />
      ) : (
        <p className="mb-6 flex items-center gap-2 rounded-2xl border bg-card px-5 py-4 text-[15px]">
          <CheckCircle2 className="size-5 shrink-0 text-agent-ink" aria-hidden="true" />
          <span>
            {copy.allDone} <span className="text-muted-foreground">{copy.allDoneHint}</span>
          </span>
        </p>
      )}
      <DoneSection done={data.done} canUndo={can('inventory:update')} />
    </>
  );
}

function Summary({ data }: Readonly<{ data: StashToday }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.today;
  const { plural } = useStashFormat();
  if (data.empty) return null;
  const parts = [
    data.shipping && data.shipping.toPick > 0 ? plural(data.shipping.toPick, copy.summaryShip) : null,
    data.buying && data.buying.products > 0 ? plural(data.buying.products, copy.summaryBuy) : null,
  ].filter(Boolean);
  return (
    <p className="text-sm text-muted-foreground">
      {parts.length > 0 ? parts.join(' ') : copy.summaryQuiet}{' '}
      <Link href="/weldstash/stock" className="text-foreground underline underline-offset-4">
        {copy.lookAhead}
      </Link>
    </p>
  );
}

export default function WeldStashTodayPage() {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.today;
  const { user } = useUser();
  const query = useStashToday();
  const name = user?.firstName?.trim();
  const greeting = greetingFor(new Date().getHours(), copy.greeting);

  if (!query.data && !query.isError) return <StashDashboardSkeleton />;

  let body: ReactNode;
  if (query.data) body = <TodayBody data={query.data} />;
  else body = <ErrorState message={t.weldstashAssistant.common.loadFailed} onRetry={() => void query.refetch()} />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-3 pt-6">
        <div className="mx-auto w-full max-w-3xl">
          <header className="mb-6 space-y-1">
            <h1 className="text-[29px] font-medium leading-tight tracking-tight">{name ? `${greeting}, ${name}` : greeting}</h1>
            {query.data ? <Summary data={query.data} /> : null}
          </header>
          {body}
        </div>
      </div>
      <AskAgentComposer placeholder={copy.composer} />
    </div>
  );
}
