/**
 * The packing station: one box at a time. Scan what goes in, take the box the
 * assistant chose, close it, make the label and mark it as sent. The older list
 * of picked and packed lists is at `?view=list`.
 */
import { useState } from 'react';
import { Check, Package, PackageCheck, Tag } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import type { PackingAdvice, PackingQueueItem } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { AppIcon } from '@/components/app-icon';
import { fill } from '@/components/weldagent/visuals/fill';
import { usePackingAdvice, usePackingQueue } from '@/hooks/queries/use-stash-assistant-queries';
import {
  usePackWeldstashPickList,
  usePrintPackingSlip,
  useShipWeldstashPickList,
} from '@/hooks/queries/use-weldstash-queries';
import { isFeatureAvailable } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationsType } from '@/lib/i18n/types';
import { countryName } from '@/lib/constants/countries';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { ItemThumb } from '../assistant/item-thumb';
import { ScanField, codeMatches } from '../components/scan-field';
import { StashTabs } from '../components/section-tabs';
import { CreateLabelsDialog } from '../shipping/components/create-labels-dialog';
import { StashListSkeleton } from '../skeletons';

type Item = PackingAdvice['items'][number];

/** The first unfinished line a scanned code belongs to. */
export function lineForScan(items: readonly Item[], counts: Readonly<Record<string, number>>, code: string): Item | undefined {
  return items.find((item) => (counts[item.itemId] ?? 0) < item.quantity && codeMatches(code, item.item.barcode, item.item.sku));
}

/** The box the assistant chose first, then the others. */
function boxesOf(advice: PackingAdvice): PackingAdvice['otherBoxes'] {
  return [...(advice.box ? [advice.box] : []), ...advice.otherBoxes];
}

function Box({ name, advice, onChoose, chosen }: Readonly<{ name: string | null; advice: PackingAdvice; chosen: string | undefined; onChoose: (id: string) => void }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.packing;
  const { number } = useStashFormat();
  const boxes = boxesOf(advice);
  const box = boxes.find((entry) => entry.id === chosen) ?? advice.box;
  const reason = {
    fits: copy.boxFits,
    no_sizes: copy.boxNoSizes,
    too_big: copy.boxTooBig,
    no_boxes: copy.boxNoBoxes,
  }[advice.boxReason];
  return (
    <section aria-labelledby="stash-box" className="space-y-3">
      <h2 id="stash-box" className="flex items-center gap-2 text-sm font-medium">
        <span aria-hidden="true">
          <AppIcon icon="weldagent" className="size-4" />
        </span>
        {name ? fill(copy.takeBox, { box: name }) : copy.boxNone}
      </h2>
      {box ? (
        <p className="text-lg font-medium">
          {fill(copy.size, { length: number(box.length), width: number(box.width), height: number(box.height), unit: box.unit })}
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {reason}
        {advice.weight !== null ? ` ${fill(copy.weight, { weight: number(advice.weight) })}` : ''}
      </p>
      {boxes.length > 1 ? (
        <Select value={box?.id} onValueChange={onChoose}>
          <SelectTrigger aria-label={copy.otherBox} className="w-full">
            <SelectValue placeholder={copy.otherBox} />
          </SelectTrigger>
          <SelectContent>
            {boxes.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </section>
  );
}

type Copy = TranslationsType['weldstashAssistant']['packing'];

/** Which box of which round the order was picked into. */
function whereText({ roundNumber, boxNumber }: PackingQueueItem, copy: Copy): string | null {
  if (boxNumber === null) return null;
  return roundNumber === null ? fill(copy.boxNo, { box: boxNumber }) : fill(copy.boxOfRound, { box: boxNumber, round: roundNumber });
}

function statusText({ sent, packed, complete }: { sent: boolean; packed: boolean; complete: boolean }, copy: Copy): string {
  if (sent) return copy.shipped;
  if (packed) return copy.packed;
  return complete ? '' : copy.allScannedFirst;
}

/** What goes in the box, and what is in it already. */
function Items({ items, counts }: Readonly<{ items: readonly Item[]; counts: Readonly<Record<string, number>> }>) {
  const copy = useI18n().t.weldstashAssistant.packing;
  const { number } = useStashFormat();
  return (
    <ul className="divide-y rounded-2xl border bg-card text-card-foreground">
      {items.map((item) => {
        const count = counts[item.itemId] ?? 0;
        const full = count >= item.quantity;
        return (
          <li key={item.itemId} className="flex items-center gap-4 px-4 py-3">
            <ItemThumb url={item.item.imageUrl} className="size-13" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{item.item.name}</p>
              <p className="text-sm text-muted-foreground">
                {fill(copy.itemCount, { done: number(count), total: number(item.quantity) })}
                {item.fragile ? ` · ${copy.fragile}` : ''}
              </p>
            </div>
            {full ? (
              <span className="flex size-9 items-center justify-center rounded-full bg-agent-soft text-agent-ink">
                <Check className="size-5" aria-hidden="true" />
                <span className="sr-only">{copy.scanned}</span>
              </span>
            ) : (
              <SoftBadge tone="neutral">{copy.scanLine}</SoftBadge>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Address({ data }: Readonly<{ data: PackingAdvice }>) {
  const copy = useI18n().t.weldstashAssistant.packing;
  const { locale } = useStashFormat();
  return (
    <section aria-label={copy.address} className="rounded-2xl border bg-card p-4 text-sm">
      {data.address ? (
        <address className="not-italic">
          {data.customerName ? <p>{data.customerName}</p> : null}
          {data.address.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {data.address.country ? <p>{countryName(data.address.country, locale)}</p> : null}
        </address>
      ) : (
        <p className="text-muted-foreground">{copy.noAddress}</p>
      )}
    </section>
  );
}

/** The station while the order is looked up, or when that failed. */
function NoAdvice({ failed, onRetry }: Readonly<{ failed: boolean; onRetry: () => void }>) {
  const { t } = useI18n();
  if (failed) return <ErrorState message={t.weldstashAssistant.common.loadFailed} onRetry={onRetry} />;
  return (
    <div className="space-y-3 p-6">
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function Station({
  entry,
  after,
  onNext,
}: Readonly<{ entry: PackingQueueItem; after: number; onNext: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.packing;
  const failed = t.weldstashAssistant.common.failed;
  const { plural } = useStashFormat();
  const { can } = usePermissions();
  const canPack = can('picklists:update');
  const canCreateLabels = isFeatureAvailable('stash-shipping') && can('weldstash:parcels:create');
  const advice = usePackingAdvice(entry.pickListId);
  const pack = usePackWeldstashPickList();
  const printSlip = usePrintPackingSlip();
  const ship = useShipWeldstashPickList();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [boxId, setBoxId] = useState<string | undefined>(undefined);
  const [packed, setPacked] = useState(false);
  const [sent, setSent] = useState(false);
  const [labels, setLabels] = useState(false);
  const [confirmShip, setConfirmShip] = useState(false);

  if (!advice.data) return <NoAdvice failed={advice.isError} onRetry={() => void advice.refetch()} />;

  const data = advice.data;
  const items = data.items;
  const complete = items.every((item) => (counts[item.itemId] ?? 0) >= item.quantity);
  const next = items.find((item) => (counts[item.itemId] ?? 0) < item.quantity);
  const addOne = (item: Item) => setCounts((map) => ({ ...map, [item.itemId]: Math.min(item.quantity, (map[item.itemId] ?? 0) + 1) }));
  const onScan = (code: string) => {
    const item = lineForScan(items, counts, code);
    if (item) addOne(item);
    else toast.error(copy.scanUnknown);
  };
  const chosenBox = boxesOf(data).find((box) => box.id === boxId) ?? data.box;
  const where = whereText(entry, copy);

  const close = () =>
    pack.mutate(entry.pickListId, {
      onSuccess: () => {
        setPacked(true);
        toast.success(copy.packed);
      },
      onError: (error) => toast.error((error as Error).message || failed),
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <div className="min-w-0 flex-1 space-y-4 p-6 lg:overflow-y-auto">
        <header className="space-y-1">
          <h1 className="text-[29px] font-medium leading-tight tracking-tight">{data.customerName ?? data.orderNumber}</h1>
          <p className="text-sm text-muted-foreground">
            {[[data.orderNumber, where].filter(Boolean).join(', '), after > 0 ? plural(after, copy.ordersAfter) : copy.lastOrder]
              .filter(Boolean)
              .join('. ')}
          </p>
        </header>
        <Items items={items} counts={counts} />
        {next && canPack && !packed ? (
          <div className="space-y-2 rounded-2xl bg-muted/60 p-4">
            <p className="text-sm font-medium">{copy.scanTitle}</p>
            <ScanField label={copy.scanTitle} placeholder="" onScan={onScan} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] text-muted-foreground">{copy.scanHint}</p>
              <Button variant="outline" className="pointer-coarse:min-h-12" aria-label={`${copy.itsIn}: ${next.item.name}`} onClick={() => addOne(next)}>
                {copy.itsIn}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      <div className="space-y-4 border-t bg-muted/30 p-6 lg:w-96 lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-t-0">
        <Box name={chosenBox?.name ?? null} advice={data} chosen={boxId} onChoose={setBoxId} />
        <Address data={data} />
        <div role="status" className="text-sm text-muted-foreground">
          {statusText({ sent, packed, complete }, copy)}
        </div>
        {!packed && canPack ? (
          <Button className="h-12 w-full text-base" disabled={!complete || pack.isPending} onClick={close}>
            {copy.pack}
          </Button>
        ) : null}
        {packed && !sent && canCreateLabels ? (
          <Button className="h-12 w-full text-base" onClick={() => setLabels(true)}>
            <Tag aria-hidden="true" />
            {copy.printLabel}
          </Button>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={printSlip.isPending}
            onClick={() => printSlip.mutate(entry.pickListId, { onError: (error) => toast.error((error as Error).message || failed) })}
          >
            {copy.printSlip}
          </Button>
          {packed && !sent && canPack ? (
            <Button variant="outline" onClick={() => setConfirmShip(true)}>
              {copy.markShipped}
            </Button>
          ) : null}
          {packed && after > 0 ? (
            <Button variant="ghost" onClick={onNext}>
              {plural(after, copy.ordersAfter)}
            </Button>
          ) : null}
        </div>
      </div>
      {labels ? <CreateLabelsDialog pickListId={entry.pickListId} open onOpenChange={(open) => !open && setLabels(false)} /> : null}
      <ConfirmDialog
        open={confirmShip}
        onOpenChange={setConfirmShip}
        title={copy.markShipped}
        description={copy.shippedDescription}
        confirmLabel={copy.markShipped}
        loading={ship.isPending}
        onConfirm={() =>
          ship.mutate(entry.pickListId, {
            onSuccess: () => {
              setConfirmShip(false);
              setSent(true);
              toast.success(copy.shipped);
            },
            onError: (error) => toast.error((error as Error).message || failed),
          })
        }
      />
    </div>
  );
}

function Queue({ queue, refetch }: Readonly<{ queue: PackingQueueItem[]; refetch: () => unknown }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.packing;
  const { plural } = useStashFormat();
  // Kept here so a box that was just closed stays up after it leaves the queue.
  const [current, setCurrent] = useState<PackingQueueItem | null>(queue[0] ?? null);
  const entry = current ?? queue[0] ?? null;
  const others = queue.filter((other) => other.pickListId !== entry?.pickListId);

  if (!entry) {
    return (
      <EmptyState
        className="m-6"
        icon={PackageCheck}
        title={copy.emptyTitle}
        description={copy.emptyText}
        action={
          <Button asChild variant="outline">
            <Link href="/weldstash/packing?view=list">{copy.seeList}</Link>
          </Button>
        }
      />
    );
  }
  return (
    <>
      {queue.length > 1 ? (
        <nav aria-label={copy.queue} className="flex shrink-0 gap-2 overflow-x-auto border-b px-4 py-2">
          {queue.map((item) => (
            <Button
              key={item.pickListId}
              size="sm"
              variant="ghost"
              aria-current={item.pickListId === entry.pickListId ? 'true' : undefined}
              className={cn(item.pickListId === entry.pickListId && 'bg-muted')}
              onClick={() => setCurrent(item)}
            >
              <Package aria-hidden="true" />
              {item.orderNumber ?? item.customerName}
              <span className="text-muted-foreground">{plural(item.items, t.weldstashAssistant.common.units)}</span>
            </Button>
          ))}
        </nav>
      ) : null}
      <Station
        key={entry.pickListId}
        entry={entry}
        after={others.length}
        onNext={() => {
          setCurrent(others[0] ?? null);
          void refetch();
        }}
      />
    </>
  );
}

export function PackingStation() {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.packing;
  const query = usePackingQueue();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <StashTabs
        group="shipping"
        active="toPack"
        counts={query.data ? { toPack: query.data.length } : undefined}
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/weldstash/packing?view=list">{copy.seeList}</Link>
          </Button>
        }
      />
      <StashGate permission="picklists:read" query={query} skeleton={<StashListSkeleton />}>
        {(queue) => <Queue queue={queue} refetch={query.refetch} />}
      </StashGate>
    </div>
  );
}
