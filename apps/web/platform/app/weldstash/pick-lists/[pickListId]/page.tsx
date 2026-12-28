import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { CheckCheck, ScanBarcode } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { DetailHeader, DetailPage } from '@weldsuite/ui/components/page-layout';
import { Progress } from '@weldsuite/ui/components/progress';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import {
  useCompleteWeldstashPickList,
  useConfirmWeldstashPickItem,
  useStartWeldstashPickList,
  useWeldstashPickList,
} from '@/hooks/queries/use-weldstash-queries';
import { getLocale, getTranslations } from '@/lib/i18n';
import type { en } from '@weldsuite/i18n/locales/en';
import { Link, useParams, useRouter } from '@/lib/router';
import { StashPickingSkeleton } from '../../skeletons';
import { PickLineCard } from '../components/pick-line-card';
import { pickListStatusLabel } from '../lib/pick-list-status';
import {
  buildConfirmInput,
  canComplete,
  isListPickable,
  needsStart,
  pickErrorCode,
  sortLines,
  summarize,
  type PickLine,
} from '../lib/picking';
import { applyScan, forgetLine, type ScanOutcome, type ScanState } from '../lib/scan';

/** What the backend answered for a line, kept until the refetched list carries it. */
type LineResult = Pick<PickLine, 'status' | 'quantityPicked' | 'quantityShort'>;

interface Message {
  text: string;
  tone: 'info' | 'success' | 'error';
}

const EMPTY_SCAN_STATE: ScanState = { counts: {}, codes: {} };

type PickingStrings = (typeof en)['weldstash']['picking'];

/** How a line is confirmed outside a scan: all of it, what is counted, or none. */
type SettleKind = 'tick' | 'short' | 'skip';

/** The status line's look per tone; nothing said yet reads as info. */
const STATUS_CLASS: Record<Message['tone'], string> = {
  error: 'min-h-6 text-sm font-medium text-destructive',
  success: 'min-h-6 text-sm font-medium text-green-700 dark:text-green-400',
  info: 'min-h-6 text-sm text-muted-foreground',
};

const lineLabel = (line: PickLine) => line.sku || line.name;

function pickedText(t: PickingStrings, line: PickLine): string {
  return t.scanPicked.replaceAll('{required}', String(line.quantityRequired)).replace('{name}', lineLabel(line));
}

/** What the status line says after a scan, or `null` to leave it. */
function scanMessage(t: PickingStrings, outcome: ScanOutcome): Message | null {
  switch (outcome.kind) {
    case 'counted':
      return {
        tone: 'info',
        text: t.scanCounted
          .replace('{name}', lineLabel(outcome.line))
          .replace('{counted}', String(outcome.counted))
          .replace('{required}', String(outcome.line.quantityRequired)),
      };
    case 'picked':
      return { tone: 'success', text: pickedText(t, outcome.line) };
    case 'no-match':
      return { tone: 'error', text: t.scanNoMatch.replace('{code}', outcome.code) };
    case 'no-open-lines':
      return { tone: 'info', text: t.scanNoOpenLines };
    case 'error':
      return { tone: 'error', text: t.scanFailed };
    case 'empty':
      return null;
  }
}

function settledQuantity(kind: SettleKind, line: PickLine, counted: number): number {
  if (kind === 'tick') return line.quantityRequired;
  if (kind === 'short') return counted;
  return 0;
}

function settledMessage(t: PickingStrings, kind: SettleKind, line: PickLine, quantity: number): Message {
  if (kind === 'tick') return { tone: 'success', text: pickedText(t, line) };
  if (kind === 'short') {
    return {
      tone: 'info',
      text: t.shortRecorded
        .replace('{name}', lineLabel(line))
        .replace('{picked}', String(quantity))
        .replace('{required}', String(line.quantityRequired)),
    };
  }
  return { tone: 'info', text: t.skipRecorded.replace('{name}', lineLabel(line)) };
}

/**
 * A failed confirm outside a scan. When the line's units were counted with a
 * code the backend refuses (`SCAN_MISMATCH`: a typo or another product's
 * barcode), that code is the problem: the line is to start over, so the next
 * try goes with its SKU or a fresh scan.
 */
function settleFailure(
  t: PickingStrings,
  line: PickLine,
  scanned: string | undefined,
  error: unknown,
): { message: Message; forget: boolean } {
  if (scanned !== undefined && pickErrorCode(error) === 'SCAN_MISMATCH') {
    return {
      forget: true,
      message: { tone: 'error', text: t.codeMismatch.replace('{code}', scanned).replace('{name}', lineLabel(line)) },
    };
  }
  return { forget: false, message: { tone: 'error', text: t.lineFailed } };
}

function PickingContent() {
  const t = getTranslations('weldstash').picking;
  const { pickListId } = useParams() as { pickListId: string };
  const router = useRouter();
  const { data, isPending, error, refetch } = useWeldstashPickList(pickListId);
  const list = data?.data;
  const start = useStartWeldstashPickList();
  const confirm = useConfirmWeldstashPickItem();
  const complete = useCompleteWeldstashPickList();

  const [scanState, setScanState] = useState<ScanState>(EMPTY_SCAN_STATE);
  const [results, setResults] = useState<Record<string, LineResult>>({});
  const [message, setMessage] = useState<Message | null>(null);
  const [scanValue, setScanValue] = useState('');
  const [working, setWorking] = useState(0);
  const scanInput = useRef<HTMLInputElement>(null);

  // Scans arrive faster than the network answers: they run one after the other,
  // each on the state the previous one left, never on a stale render.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const stateRef = useRef(scanState);
  const linesRef = useRef<PickLine[]>([]);

  const lines = useMemo(
    () => sortLines((list?.items ?? []).map((item) => (results[item.id] ? { ...item, ...results[item.id] } : item))),
    [list?.items, results],
  );
  linesRef.current = lines;

  const exclusive = useCallback((task: () => Promise<void>) => {
    setWorking((n) => n + 1);
    const run = queue.current.then(task).finally(() => setWorking((n) => n - 1));
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  const updateScanState = useCallback((next: ScanState) => {
    stateRef.current = next;
    setScanState(next);
  }, []);

  // A pending or assigned list is started when its picking screen opens.
  const started = useRef(false);
  const startList = start.mutate;
  useEffect(() => {
    if (!list || started.current || !needsStart(list.status)) return;
    started.current = true;
    startList(list.id, { onError: () => setMessage({ tone: 'error', text: t.startFailed }) });
  }, [list, startList, t.startFailed]);

  const confirmLine = useCallback(
    async (line: PickLine, input: Parameters<typeof confirm.mutateAsync>[0]['input']) => {
      const answer = await confirm.mutateAsync({ id: pickListId, itemId: line.id, input });
      const { status, quantityPicked, quantityShort } = answer.data;
      setResults((previous) => ({ ...previous, [line.id]: { status, quantityPicked, quantityShort } }));
      return answer;
    },
    [confirm, pickListId],
  );

  const onScan = (event: FormEvent) => {
    event.preventDefault();
    const value = scanValue;
    setScanValue('');
    scanInput.current?.focus();
    if (!value.trim()) return;
    void exclusive(async () => {
      const result = await applyScan(linesRef.current, value, stateRef.current, confirmLine);
      updateScanState(result.state);
      const next = scanMessage(t, result.outcome);
      if (next) setMessage(next);
    });
  };

  /** Confirms a line outside a scan: a tick (all of it), a short pick (what is counted) or a skip (none). */
  const settle = (line: PickLine, kind: SettleKind) => {
    void exclusive(async () => {
      const counted = stateRef.current.counts[line.id] ?? 0;
      const scanned = stateRef.current.codes[line.id];
      const input = buildConfirmInput(line, settledQuantity(kind, line, counted), {
        scanned,
        short: kind !== 'tick',
      });
      if (!input) return;
      try {
        await confirmLine(line, input);
      } catch (error) {
        const failure = settleFailure(t, line, scanned, error);
        if (failure.forget) updateScanState(forgetLine(stateRef.current, line.id));
        setMessage(failure.message);
        return;
      }
      updateScanState(forgetLine(stateRef.current, line.id));
      setMessage(settledMessage(t, kind, line, input.quantity));
    });
  };

  const setCount = (line: PickLine, counted: number) => {
    const clamped = Math.max(0, Math.min(counted, line.quantityRequired));
    const current = stateRef.current;
    // Back to nothing counted: the code those units were scanned with goes too.
    updateScanState(
      clamped === 0 ? forgetLine(current, line.id) : { ...current, counts: { ...current.counts, [line.id]: clamped } },
    );
  };

  const finish = async () => {
    try {
      await complete.mutateAsync(pickListId);
      toast.success(t.completed);
      router.push('/weldstash/packing');
    } catch (err) {
      toast.error((err as Error).message || t.completeFailed);
    }
  };

  if (isPending) return <StashPickingSkeleton />;
  if (error || !list) {
    return (
      <div className="p-6">
        <ErrorState message={t.loadFailed} onRetry={() => void refetch()} />
      </div>
    );
  }

  const pickable = isListPickable(list.status);
  const summary = summarize(lines);
  const completable = pickable && canComplete(lines);
  const busy = working > 0 || !pickable;
  const percent = summary.total === 0 ? 0 : Math.round((summary.resolved / summary.total) * 100);

  return (
    <DetailPage className="space-y-4 p-3 pb-0 sm:space-y-6 sm:p-6 sm:pb-0">
      <DetailHeader
        title={t.title.replace('{number}', list.pickListNumber)}
        badges={
          <SoftBadge tone={pickable ? 'neutral' : 'success'}>
            {pickListStatusLabel(list.status)}
          </SoftBadge>
        }
        onBack={() => router.push('/weldstash/pick-lists')}
        backLabel={t.back}
      />

      {start.isPending ? <p className="text-sm text-muted-foreground">{t.starting}</p> : null}

      {pickable ? null : (
        <InfoBanner variant="info">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{t.notPickable.replace('{status}', pickListStatusLabel(list.status).toLocaleLowerCase(getLocale()))}</span>
            <Button asChild size="sm" variant="outline">
              <Link href="/weldstash/packing">{t.goToPacking}</Link>
            </Button>
          </div>
        </InfoBanner>
      )}

      {pickable ? (
        <form onSubmit={onScan} className="space-y-2">
          <label htmlFor="pick-scan" className="flex items-center gap-1.5 text-sm font-medium">
            <ScanBarcode className="size-4" aria-hidden="true" />
            {t.scanLabel}
          </label>
          <p id="pick-scan-hint" className="text-sm text-muted-foreground">
            {t.scanHint}
          </p>
          <div className="flex gap-2">
            <Input
              id="pick-scan"
              ref={scanInput}
              value={scanValue}
              onChange={(event) => setScanValue(event.target.value)}
              aria-describedby="pick-scan-hint"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              autoFocus
              className="h-11 text-base"
            />
            <Button type="submit" className="min-h-11" disabled={!scanValue.trim()}>
              {t.scanButton}
            </Button>
          </div>
        </form>
      ) : null}

      {/* One polite region for every scan result: scanners work eyes-free. */}
      <p
        role="status"
        aria-live="polite"
        data-testid="scan-status"
        className={STATUS_CLASS[message?.tone ?? 'info']}
      >
        {message?.text}
      </p>

      <section aria-labelledby="pick-lines-heading" className="space-y-3">
        <h2 id="pick-lines-heading" className="text-base font-semibold">
          {t.linesHeading}
        </h2>
        <ul className="space-y-3">
          {lines.map((line) => (
            <PickLineCard
              key={line.id}
              line={line}
              counted={scanState.counts[line.id] ?? 0}
              code={scanState.codes[line.id]}
              busy={busy}
              onCountChange={setCount}
              onTick={(l) => settle(l, 'tick')}
              onShort={(l) => settle(l, 'short')}
              onSkip={(l) => settle(l, 'skip')}
            />
          ))}
        </ul>
      </section>

      <div className="sticky bottom-0 -mx-3 space-y-2 border-t bg-background p-3 sm:-mx-6 sm:px-6">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>{t.progress.replace('{done}', String(summary.resolved)).replace('{total}', String(summary.total))}</span>
          {summary.open > 0 && pickable ? (
            <span id="pick-complete-hint" className="text-muted-foreground">
              {t.completeOpen.replace('{open}', String(summary.open))}
            </span>
          ) : null}
        </div>
        <Progress value={percent} aria-label={t.linesHeading} />
        {pickable ? (
          <Button
            type="button"
            size="lg"
            className="min-h-11 w-full"
            disabled={!completable || working > 0 || complete.isPending}
            aria-describedby={summary.open > 0 ? 'pick-complete-hint' : undefined}
            onClick={() => void finish()}
          >
            <CheckCheck aria-hidden="true" />
            {t.complete}
          </Button>
        ) : null}
      </div>
    </DetailPage>
  );
}

export default function WeldStashPickingPage() {
  return <PickingContent />;
}
