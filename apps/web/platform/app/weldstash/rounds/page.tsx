/**
 * Picking a round, stop by stop, on a phone or a desk: where to go, what to
 * take, which box it goes in. A scan of the product takes all of it; less than
 * asked is written down as short.
 */
import { useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, ListChecks } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Progress } from '@weldsuite/ui/components/progress';
import type { RoundWalk } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useCancelRound, useFinishRound, useStashRound } from '@/hooks/queries/use-stash-assistant-queries';
import { useConfirmWeldstashPickItem } from '@/hooks/queries/use-weldstash-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useParams, useRouter } from '@/lib/router';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { ItemThumb } from '../assistant/item-thumb';
import { ScanField, codeMatches } from '../components/scan-field';
import { StashPickingSkeleton } from '../skeletons';

type Stop = RoundWalk['stops'][number];

/**
 * `taken` units shared over the stop's boxes, the first box first. A box that
 * was written down already keeps what it has and is left out: after a save
 * that failed halfway, only the rest is sent again.
 */
export function shareOverBoxes(lines: Stop['lines'], taken: number): Array<{ line: Stop['lines'][number]; quantity: number; short: boolean }> {
  const open = lines.filter((line) => !line.done);
  let left = lines.reduce((rest, line) => (line.done ? Math.max(0, rest - line.picked) : rest), taken);
  return open.map((line) => {
    const quantity = Math.min(line.quantity, left);
    left -= quantity;
    return { line, quantity, short: quantity < line.quantity };
  });
}

/** Taking what the stop asks: a scan, a press, or how many there were when it is not enough. */
function StopActions({
  stop,
  canPick,
  saving,
  short,
  onScan,
  onTake,
  onShort,
}: Readonly<{
  stop: Stop;
  canPick: boolean;
  saving: boolean;
  /** Asks how many there were. */
  short: boolean;
  onScan: (code: string) => void;
  onTake: (taken: number) => void;
  onShort: () => void;
}>) {
  const copy = useI18n().t.weldstashAssistant.pick;
  if (stop.done) {
    return (
      <p className="flex items-center justify-center gap-2 text-agent-ink">
        <CheckCircle2 className="size-5" aria-hidden="true" />
        {copy.scanned}
      </p>
    );
  }
  if (!canPick) return null;
  return (
    <>
      <ScanField key={stop.id} label={copy.scan} onScan={onScan} disabled={saving} />
      {short ? (
        <form
          className="space-y-2 rounded-xl border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            const taken = Number(new FormData(event.currentTarget).get('taken'));
            onTake(Math.max(0, Math.min(stop.quantity, Math.trunc(taken) || 0)));
          }}
        >
          <Label htmlFor="stash-short">{copy.notEnoughTitle}</Label>
          <Input id="stash-short" name="taken" type="number" inputMode="numeric" min={0} max={stop.quantity} required autoFocus className="h-12 text-lg" />
          <Button type="submit" className="h-12 w-full" disabled={saving}>
            {copy.confirmShort}
          </Button>
        </form>
      ) : null}
      <Button className="h-14 w-full text-base" disabled={saving} onClick={() => onTake(stop.quantity)}>
        {copy.taken}
      </Button>
      <Button variant="outline" className="h-12 w-full" disabled={saving} aria-expanded={short} onClick={onShort}>
        {copy.notEnough}
      </Button>
    </>
  );
}

function Walk({ round, refetch }: Readonly<{ round: RoundWalk; refetch: () => unknown }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.pick;
  const format = useStashFormat();
  const router = useRouter();
  const { can } = usePermissions();
  const canPick = can('picklists:update');
  const confirm = useConfirmWeldstashPickItem();
  const finish = useFinishRound();
  const cancel = useCancelRound();
  const [chosen, setChosen] = useState<number | null>(null);
  const [shortOf, setShortOf] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [stopping, setStopping] = useState(false);

  const total = round.stops.length;
  const firstOpen = round.stops.findIndex((stop) => !stop.done);
  const index = chosen ?? (firstOpen === -1 ? total : firstOpen);
  const stop = round.stops[index];
  const done = round.stops.filter((entry) => entry.done).length;

  const take = async (entry: Stop, taken: number, scanned?: string) => {
    const productBarcode = scanned ?? entry.item.barcode ?? entry.item.sku ?? '';
    setSaving(true);
    try {
      for (const { line, quantity, short } of shareOverBoxes(entry.lines, taken)) {
        await confirm.mutateAsync({
          id: line.pickListId,
          itemId: line.itemId,
          input: {
            quantity,
            productBarcode,
            ...(entry.locationCode ? { locationBarcode: entry.locationCode } : {}),
            ...(short ? { short: true } : {}),
          },
        });
      }
      setShortOf(null);
      setChosen(null);
    } catch (error) {
      toast.error(copy.saveFailed, { description: (error as Error).message });
    } finally {
      setSaving(false);
      await refetch();
    }
  };

  const onScan = (code: string) => {
    if (!stop || stop.done) return;
    if (codeMatches(code, stop.item.barcode, stop.item.sku)) void take(stop, stop.quantity, code);
    else if (codeMatches(code, stop.locationCode)) toast.success(stop.locationCode ?? '');
    else toast.error(copy.wrongCode);
  };

  const finishRound = () =>
    finish.mutate(round.id, {
      onSuccess: () => router.push('/weldstash/packing'),
      onError: (error) => toast.error(copy.finishFailed, { description: error.message }),
    });

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-4">
      <header className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="text-xl font-medium">{fill(copy.title, { number: round.number })}</h1>
          <p className="text-sm text-muted-foreground" role="status">
            {fill(copy.stopOf, { current: Math.min(index + 1, total), total })}
          </p>
        </div>
        <Progress value={total === 0 ? 0 : (done / total) * 100} aria-label={fill(copy.title, { number: round.number })} />
      </header>

      {stop ? (
        <>
          <section className="rounded-2xl border bg-card p-4 text-center text-card-foreground">
            <p className="text-sm text-muted-foreground">{copy.goTo}</p>
            <p className="text-5xl font-semibold tracking-tight">{stop.locationCode ?? copy.noBin}</p>
          </section>
          <section className="flex items-center gap-4 rounded-2xl border bg-card p-4 text-card-foreground">
            <ItemThumb url={stop.item.imageUrl} className="size-20" />
            <div className="min-w-0">
              <p className="text-lg font-medium leading-snug">{stop.item.name}</p>
              <p className="text-sm text-muted-foreground">{stop.item.sku}</p>
              <p className="text-2xl font-semibold">{fill(copy.take, { count: format.number(stop.quantity) })}</p>
              {stop.lotNumber ? <p className="text-sm text-muted-foreground">{fill(copy.lot, { lot: stop.lotNumber })}</p> : null}
              {stop.expiresOn ? <p className="text-sm text-muted-foreground">{fill(copy.expires, { date: format.day(stop.expiresOn) })}</p> : null}
            </div>
          </section>
          <section aria-label={copy.putIn}>
            <h2 className="mb-1.5 text-sm text-muted-foreground">{copy.putIn}</h2>
            <ul className="grid grid-cols-2 gap-2">
              {stop.lines.map((line) => {
                const box = round.boxes.find((entry) => entry.number === line.box);
                return (
                  <li key={line.itemId} className="rounded-xl border p-3">
                    <p className="font-medium">{fill(copy.box, { number: line.box })}</p>
                    <p className="text-2xl font-semibold tabular-nums">{format.number(line.quantity)}</p>
                    <p className="truncate text-xs text-muted-foreground">{box?.customerName ?? box?.orderNumber}</p>
                  </li>
                );
              })}
            </ul>
          </section>
          <StopActions
            stop={stop}
            canPick={canPick}
            saving={saving}
            short={shortOf === stop.id}
            onScan={onScan}
            onTake={(taken) => void take(stop, taken)}
            onShort={() => setShortOf(shortOf === stop.id ? null : stop.id)}
          />
        </>
      ) : (
        <EmptyState
          icon={ListChecks}
          title={copy.doneTitle}
          description={copy.doneText}
          action={
            canPick ? (
              <Button className="h-12" disabled={finish.isPending} onClick={finishRound}>
                {copy.finish}
              </Button>
            ) : undefined
          }
        />
      )}

      <nav className="flex justify-between gap-2">
        <Button variant="ghost" className="h-12" disabled={index <= 0} onClick={() => setChosen(index - 1)}>
          <ChevronLeft aria-hidden="true" />
          {copy.previous}
        </Button>
        <Button variant="ghost" className="h-12" disabled={index >= total} onClick={() => setChosen(index + 1)}>
          {copy.next}
          <ChevronRight aria-hidden="true" />
        </Button>
      </nav>
      {done === 0 && canPick ? (
        <Button variant="link" className="text-muted-foreground" onClick={() => setStopping(true)}>
          {copy.cancel}
        </Button>
      ) : null}
      <ConfirmDialog
        open={stopping}
        onOpenChange={setStopping}
        title={copy.cancel}
        description={copy.cancelText}
        confirmLabel={copy.cancel}
        loading={cancel.isPending}
        onConfirm={() =>
          cancel.mutate(round.id, {
            onSuccess: () => router.push('/weldstash/shipping'),
            onError: (error) => toast.error(t.weldstashAssistant.common.failed, { description: error.message }),
          })
        }
      />
    </div>
  );
}

export default function StashRoundPage() {
  const { roundId } = useParams() as { roundId: string };
  const query = useStashRound(roundId);
  return (
    <div className="h-full overflow-y-auto">
      <StashGate permission="picklists:read" query={query} skeleton={<StashPickingSkeleton />}>
        {(round) => <Walk round={round} refetch={query.refetch} />}
      </StashGate>
    </div>
  );
}
