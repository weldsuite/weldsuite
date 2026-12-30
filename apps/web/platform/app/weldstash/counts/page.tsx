/**
 * Counting, on a phone or a desk. It never says what the books expect: a person
 * types what they see (`?count=<id>`), and only then hears how it compares.
 */
import { useState } from 'react';
import { CheckCircle2, ClipboardCheck } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Progress } from '@weldsuite/ui/components/progress';
import type { CountIdeas, CountLineResult, CountRound, StartCountInput } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useCountIdeas, useCountLine, useCountRound, useStartCount } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter, useSearchParams } from '@/lib/router';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { ItemThumb } from '../assistant/item-thumb';
import { ScanField, codeMatches } from '../components/scan-field';
import { StashTabs } from '../components/section-tabs';
import { StashListSkeleton, StashPickingSkeleton } from '../skeletons';
import { Keypad } from './keypad';

function Ideas({ data }: Readonly<{ data: CountIdeas }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.count;
  const format = useStashFormat();
  const router = useRouter();
  const { can } = usePermissions();
  const start = useStartCount();
  const canCount = can('inventory:update');

  const begin = (input: StartCountInput) =>
    start.mutate(input, {
      onSuccess: (round) => router.push(`/weldstash/counts?count=${round.id}`),
      onError: (error) => toast.error(copy.startFailed, { description: error.message }),
    });

  if (data.open.length === 0 && data.bins.length === 0) {
    return <EmptyState icon={ClipboardCheck} title={copy.noIdeasTitle} description={copy.noIdeasText} />;
  }
  return (
    <div className="space-y-6">
      {data.open.length > 0 ? (
        <section aria-label={copy.open} className="space-y-2">
          <h2 className="font-medium">{copy.open}</h2>
          {data.open.map((count) => (
            <div key={count.id} className="flex items-center justify-between gap-3 rounded-2xl border p-4">
              <p className="text-sm">{fill(copy.openLine, { number: count.countNumber, counted: count.counted, lines: count.lines })}</p>
              <Button asChild className="h-11">
                <Link href={`/weldstash/counts?count=${count.id}`}>{copy.continue}</Link>
              </Button>
            </div>
          ))}
        </section>
      ) : null}
      {data.bins.length > 0 ? (
        <section aria-label={copy.startTitle} className="space-y-2">
          <h2 className="font-medium">{copy.startTitle}</h2>
          <ul className="divide-y rounded-2xl border bg-card text-card-foreground">
            {data.bins.map((bin) => (
              <li key={bin.locationId} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-medium">{fill(copy.bin, { code: bin.code })}</p>
                  <p className="text-[13px] text-muted-foreground">
                    {format.plural(bin.products, copy.binProducts)}
                    {' · '}
                    {bin.lastCountedOn ? fill(copy.lastCounted, { date: format.day(bin.lastCountedOn) }) : copy.neverCounted}
                  </p>
                </div>
                {canCount ? (
                  <Button variant="outline" className="h-11" disabled={start.isPending} aria-label={`${copy.startOne}: ${bin.code}`} onClick={() => begin({ locationIds: [bin.locationId] })}>
                    {copy.start}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {canCount && data.bins.length > 1 ? (
            <Button className="h-14 w-full text-base" disabled={start.isPending} onClick={() => begin({ locationIds: data.bins.map((bin) => bin.locationId) })}>
              {format.plural(data.bins.length, copy.startAll)}
            </Button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function Counting({ round, refetch }: Readonly<{ round: CountRound; refetch: () => unknown }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.count;
  const format = useStashFormat();
  const { can } = usePermissions();
  const count = useCountLine();
  const [chosen, setChosen] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [results, setResults] = useState<Record<string, CountLineResult>>({});
  const [last, setLast] = useState<CountLineResult['outcome'] | null>(null);

  const open = round.lines.filter((line) => line.counted === null && !results[line.id]);
  const line = open.find((entry) => entry.id === chosen) ?? open[0];
  const done = round.lines.length - open.length;
  const feedback = last === 'right' ? copy.right : last === 'booked' ? copy.booked : last === 'question' ? copy.asked : null;

  const submit = () => {
    if (!line) return;
    count.mutate(
      { id: round.id, lineId: line.id, input: { counted: Number(value) } },
      {
        onSuccess: (result) => {
          setResults((map) => ({ ...map, [result.id]: result }));
          setLast(result.outcome);
          setValue('');
          setChosen(null);
          void refetch();
        },
        onError: (error) => toast.error(copy.failed, { description: error.message }),
      },
    );
  };

  const jump = (code: string) => {
    const match = open.find((entry) => codeMatches(code, entry.item.barcode, entry.item.sku, entry.locationCode));
    if (match) {
      setChosen(match.id);
      setValue('');
    } else toast.error(t.weldstashAssistant.pick.wrongCode);
  };

  const outcomes = Object.values(results);
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{fill(copy.of, { current: Math.min(done + 1, round.lines.length), total: round.lines.length })}</p>
        <Progress value={round.lines.length === 0 ? 0 : (done / round.lines.length) * 100} aria-label={copy.title} />
      </div>
      <p role="status" className="min-h-5 text-sm text-agent-ink">{feedback}</p>
      {line ? (
        <>
          <div className="space-y-1 text-center">
            <p className="text-sm text-muted-foreground">{copy.question}</p>
            <p className="text-4xl font-semibold tracking-tight">{line.locationCode ?? copy.noBin}</p>
          </div>
          <div className="flex items-center gap-4 rounded-2xl border p-4">
            <ItemThumb url={line.item.imageUrl} className="size-16" />
            <div className="min-w-0">
              <p className="font-medium">{line.item.name}</p>
              <p className="text-sm text-muted-foreground">
                {[line.item.sku, line.lotNumber ? fill(t.weldstashAssistant.pick.lot, { lot: line.lotNumber }) : null].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
          {can('inventory:update') ? (
            <>
              <Keypad
                key={line.id}
                value={value}
                onChange={setValue}
                onSubmit={submit}
                disabled={count.isPending}
                labels={{ keypad: copy.keypad, erase: copy.erase, value: copy.value, submit: copy.submit }}
              />
              <ScanField label={copy.scanSkip} onScan={jump} />
            </>
          ) : null}
          <p className="text-center text-[13px] text-muted-foreground">{copy.fresh}</p>
        </>
      ) : (
        <div className="space-y-3 rounded-2xl border p-6 text-center">
          <CheckCircle2 className="mx-auto size-8 text-agent-ink" aria-hidden="true" />
          <h2 className="text-lg font-medium">{copy.finishedTitle}</h2>
          {outcomes.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              {fill(copy.finishedText, {
                right: format.number(outcomes.filter((entry) => entry.outcome === 'right').length),
                booked: format.number(outcomes.filter((entry) => entry.outcome === 'booked').length),
                questions: format.number(outcomes.filter((entry) => entry.outcome === 'question').length),
              })}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-center gap-2">
            {outcomes.some((entry) => entry.outcome === 'question') ? (
              <Button asChild className="h-11">
                <Link href="/weldstash/questions">{copy.toQuestions}</Link>
              </Button>
            ) : null}
            <Button asChild variant="outline" className="h-11">
              <Link href="/weldstash/counts">{copy.another}</Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Round({ id }: Readonly<{ id: string }>) {
  const query = useCountRound(id);
  return (
    <StashGate permission="inventory:read" query={query} skeleton={<StashPickingSkeleton />}>
      {(round) => <Counting key={round.id} round={round} refetch={query.refetch} />}
    </StashGate>
  );
}

function IdeasScreen() {
  const query = useCountIdeas();
  return (
    <StashGate permission="inventory:read" query={query} skeleton={<StashListSkeleton />}>
      {(data) => <Ideas data={data} />}
    </StashGate>
  );
}

export default function StashCountsPage() {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.count;
  const id = useSearchParams().get('count');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <StashTabs group="stock" active="counts" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-md space-y-4 px-4 py-5">
          <header className="space-y-1">
            <h1 className="text-2xl font-medium tracking-tight">{copy.title}</h1>
            <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
          </header>
          {id ? <Round id={id} /> : <IdeasScreen />}
        </div>
      </div>
    </div>
  );
}
