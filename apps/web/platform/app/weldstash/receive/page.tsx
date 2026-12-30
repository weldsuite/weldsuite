/**
 * Receiving a delivery, on a phone or a desk: a photo of the packing slip is read
 * against the order (AI), or the person counts it themselves (`?order=<id>`).
 */
import { useRef, useState, type ChangeEvent } from 'react';
import { Camera, PackageOpen, ShieldAlert, Upload } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import type { ReadSlip, ReadSlipInput } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { usePurchaseOrder, usePurchaseOrderLines } from '@/hooks/queries/use-purchasing-queries';
import { isStashAssistantAiAvailable, useReadSlip } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useSearchParams } from '@/lib/router';
import { initialReceiveRows } from '../purchase-orders/lib/receive';
import { ReceiveLines, type ReceiveLine } from './receive-lines';

const MAX_BYTES = 10 * 1024 * 1024;

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The file could not be read', { cause: reader.error }));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}

function SlipButtons({ onFile, again, busy }: Readonly<{ onFile: (file: File) => void; again: boolean; busy: boolean }>) {
  const copy = useI18n().t.weldstashAssistant.receive;
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onFile(file);
  };
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-label={copy.photo} onChange={change} />
      <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="sr-only" tabIndex={-1} aria-label={copy.file} onChange={change} />
      <Button className="h-14 flex-1 text-base" variant={again ? 'outline' : 'default'} disabled={busy} onClick={() => camera.current?.click()}>
        <Camera aria-hidden="true" />
        {again ? copy.again : copy.photo}
      </Button>
      <Button className="h-14 text-base" variant="outline" disabled={busy} onClick={() => picker.current?.click()}>
        <Upload aria-hidden="true" />
        {copy.file}
      </Button>
    </div>
  );
}

/** The order's own lines, for counting by hand. */
function ByHand({ orderId }: Readonly<{ orderId: string }>) {
  const { t } = useI18n();
  const order = usePurchaseOrder(orderId);
  const lines = usePurchaseOrderLines(orderId);
  if (lines.data === undefined) {
    if (lines.isError) return <ErrorState message={t.weldstashAssistant.common.loadFailed} onRetry={() => void lines.refetch()} />;
    return <Skeleton className="h-40 w-full" />;
  }
  const rows: ReceiveLine[] = initialReceiveRows(lines.data, {}).map((row) => ({
    lineId: row.itemId,
    name: row.name,
    imageUrl: null,
    expected: row.remaining,
    locationCode: null,
  }));
  return (
    <div className="space-y-3">
      {order.data ? <p className="text-sm text-muted-foreground">{order.data.poNumber}</p> : null}
      <ReceiveLines key={orderId} orderId={orderId} lines={rows} />
    </div>
  );
}

/** The orders a slip may belong to, when it does not say which. */
function ChooseOrder({ candidates, onChoose }: Readonly<{ candidates: ReadSlip['candidates']; onChoose: (id: string) => void }>) {
  const copy = useI18n().t.weldstashAssistant.receive;
  return (
    <section aria-label={copy.chooseOrder} className="space-y-2">
      <h2 className="font-medium">{candidates.length > 0 ? copy.chooseOrder : copy.noOrder}</h2>
      {candidates.map((candidate) => (
        <Button
          key={candidate.id}
          variant="outline"
          className="h-12 w-full justify-start"
          onClick={() => onChoose(candidate.id)}
        >
          {[candidate.poNumber, candidate.supplierName].filter(Boolean).join(', ')}
        </Button>
      ))}
    </section>
  );
}

function SlipStatus({ reading, tooBig, unread, canCount }: Readonly<{ reading: boolean; tooBig: boolean; unread: boolean; canCount: boolean }>) {
  const copy = useI18n().t.weldstashAssistant.receive;
  let problem = '';
  if (tooBig) problem = copy.tooBig;
  else if (unread) problem = canCount ? copy.readFailed : copy.readFailedNoOrder;
  return (
    <div role="status" className="text-sm">
      {reading ? <span className="animate-pulse text-muted-foreground">{copy.reading}</span> : null}
      {problem && !reading ? <span className="text-destructive">{problem}</span> : null}
    </div>
  );
}

function Receive() {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.receive;
  const orderId = useSearchParams().get('order') ?? '';
  const ai = isStashAssistantAiAvailable();
  const read = useReadSlip();
  const [slip, setSlip] = useState<ReadSlip | null>(null);
  const [myself, setMyself] = useState(false);
  const [badFile, setBadFile] = useState<'tooBig' | 'unreadable' | null>(null);
  const [last, setLast] = useState<ReadSlipInput | null>(null);

  const send = (input: ReadSlipInput) => {
    setLast(input);
    read.mutate(input, {
      onSuccess: (result) => {
        setSlip(result);
        setMyself(false);
      },
    });
  };

  const onFile = async (file: File) => {
    setSlip(null);
    const tooBig = file.size > MAX_BYTES;
    setBadFile(tooBig ? 'tooBig' : null);
    if (tooBig) return;
    try {
      send({ mime: file.type, data: await fileToBase64(file), ...(orderId ? { purchaseOrderId: orderId } : {}) });
    } catch {
      setBadFile('unreadable');
    }
  };

  const found = slip?.purchaseOrder ?? null;
  const unread = read.isError || badFile === 'unreadable';
  const manual = orderId !== '' && !slip && !read.isPending && (myself || !ai || unread);

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-medium tracking-tight">{copy.title}</h1>
        {ai ? <p className="text-sm text-muted-foreground">{copy.subtitle}</p> : null}
      </header>

      {ai ? <SlipButtons onFile={(file) => void onFile(file)} again={slip !== null} busy={read.isPending} /> : null}
      <SlipStatus reading={read.isPending} tooBig={badFile === 'tooBig'} unread={unread} canCount={orderId !== ''} />

      {slip && found ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{fill(copy.delivery, { supplier: found.supplierName ?? '—', number: found.poNumber })}</p>
          <ReceiveLines
            key={`${found.id}:${slip.slipNumber ?? ''}`}
            orderId={found.id}
            unknown={slip.unknown}
            lines={slip.lines.map((line) => ({
              lineId: line.lineId,
              name: line.name,
              imageUrl: line.item?.imageUrl ?? null,
              expected: line.expected,
              onSlip: line.onSlip,
              locationCode: line.locationCode,
            }))}
          />
        </div>
      ) : null}

      {slip && !found ? <ChooseOrder candidates={slip.candidates} onChoose={(id) => last && send({ ...last, purchaseOrderId: id })} /> : null}

      {manual ? <ByHand orderId={orderId} /> : null}

      <div className="flex flex-wrap justify-center gap-2">
        {orderId && ai && !manual ? (
          <Button variant="ghost" className="h-12" onClick={() => { setSlip(null); setMyself(true); }}>
            {copy.myself}
          </Button>
        ) : null}
        <Button asChild variant="link" className="h-12">
          <Link href="/weldstash/purchase-orders">{copy.orderList}</Link>
        </Button>
      </div>
      {!orderId && !ai ? <EmptyState icon={PackageOpen} title={copy.noSlipOrder} /> : null}
    </div>
  );
}

export default function StashReceivePage() {
  const { t } = useI18n();
  const { can, isLoading } = usePermissions();
  let body;
  if (isLoading) body = <Skeleton className="h-64 w-full" />;
  else if (!can('purchase_orders:read')) {
    body = <EmptyState icon={ShieldAlert} title={t.weldstashAssistant.common.noAccessTitle} description={t.weldstashAssistant.common.noAccessText} />;
  } else body = <Receive />;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-xl px-4 py-5">{body}</div>
    </div>
  );
}
