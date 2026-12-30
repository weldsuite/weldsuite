/**
 * What the bank balance does next (edition feature `books-assistant`): the
 * open invoices and bills, the payments that come back and the VAT, as one
 * line. The person tries something, in their own words, and sees the balance
 * with and without it. Nothing is stored and nothing in the books changes.
 */
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ComparisonChart } from '@weldsuite/ui/components/comparison-chart';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { AppIcon } from '@/components/app-icon';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { RecordLink } from '@/components/object-panel/record-link';
import { LeadIsland, type LeadAction } from '@/components/weldagent/work/lead-island';
import {
  isBooksAssistantAiAvailable,
  isBooksAssistantAvailable,
  useForecast,
  useWhatIf,
} from '@/hooks/queries/use-weldbooks-assistant-queries';
import type { Forecast } from '@/lib/api/domains/weldbooks-assistant';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useChartFormat } from '../../dashboard/components/use-chart-format';
import { fill } from '../question-model';
import {
  addDays,
  balances,
  inOrder,
  largestCustomer,
  lowest,
  otherStarts,
  payLate,
  planEvents,
  verdict,
  type AheadEvent,
  type BalanceDay,
  type Late,
  type Plan,
} from './look-ahead';

/** Five months: long enough to see what someone new costs. */
const DAYS = 150;
const LATE_DAYS = 30;
const PLAN_COLOR = 'var(--agent)';
const KEEP_COLOR = 'var(--destructive)';

const COLUMNS = 'grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-baseline gap-x-4 px-4 md:px-6';

function LegendItem({ color, dashed, children }: Readonly<{ color: string; dashed?: boolean; children: ReactNode }>) {
  return (
    <li className="flex items-center gap-2">
      <span aria-hidden="true" className="w-4 border-t-2" style={{ borderColor: color, borderStyle: dashed ? 'dashed' : 'solid' }} />
      {children}
    </li>
  );
}

function planText(plan: Plan, copy: { month: string; once: string }, format: ReturnType<typeof useWeldbooksFormat>, currency: string) {
  return fill(plan.kind === 'monthly' ? copy.month : copy.once, {
    label: plan.label,
    amount: format.formatMoney(plan.amount.replace(/^-/, ''), currency),
    date: format.formatDate(plan.from),
  });
}

function BalanceChart({
  forecast,
  days,
  before,
  plan,
  late,
}: Readonly<{ forecast: Forecast; days: readonly BalanceDay[]; before: readonly BalanceDay[] | null; plan: Plan | null; late: Late | null }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.ahead;
  const format = useWeldbooksFormat();
  const chart = useChartFormat();
  const { keepAtLeast } = forecast;
  const lateWords = late?.customer ? copy.lateCustomer : copy.lateAll;
  const lateText = late ? fill(lateWords, { customer: late.customer ?? '', days: String(late.days) }) : null;
  const tried = [plan ? planText(plan, copy.legend, format, forecast.currency) : null, lateText].filter(Boolean).join(' · ');
  return (
    <section aria-label={copy.title} className="border-b px-4 pb-6 pt-5 md:px-6">
      {tried || keepAtLeast !== null ? (
        <ul className="mb-5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
          <LegendItem color={PLAN_COLOR}>{tried || copy.legend.balance}</LegendItem>
          {before ? (
            <LegendItem color="var(--muted-foreground)" dashed>
              {copy.legend.without}
            </LegendItem>
          ) : null}
          {keepAtLeast !== null ? (
            <LegendItem color={KEEP_COLOR}>{fill(copy.legend.keep, { amount: format.formatMoney(keepAtLeast, forecast.currency) })}</LegendItem>
          ) : null}
        </ul>
      ) : null}
      <ComparisonChart
        variant="card"
        color={PLAN_COLOR}
        points={days.map((day, index) => ({
          month: day.date,
          value: day.balance,
          ...(before ? { compareMonth: day.date, compareValue: before[index]!.balance } : {}),
        }))}
        label={copy.legend.balance}
        compareLabel={copy.legend.without}
        formatTick={(date) => format.formatDate(date)}
        formatAxisValue={chart.compactMoney}
        formatValue={(value) => format.formatMoney(value, forecast.currency)}
        formatPeriod={(date) => format.formatDate(date)}
        referenceLines={keepAtLeast === null ? [] : [{ key: 'keep', y: keepAtLeast, stroke: KEEP_COLOR }]}
        className="aspect-auto h-[280px] w-full"
      />
    </section>
  );
}

function EventName({ event }: Readonly<{ event: AheadEvent }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.ahead;
  if ((event.kind === 'invoice' || event.kind === 'bill') && event.id) {
    return <RecordLink type={event.kind} id={event.id} label={event.label || copy.kinds[event.kind]} />;
  }
  if (event.kind === 'usual') return <>{Number(event.amount) > 0 ? copy.usualIn : copy.usualOut}</>;
  return <>{event.label || copy.kinds[event.kind]}</>;
}

/** Everything the line is made of, so the person can see what was counted and what was not. */
function Counted({ events, currency }: Readonly<{ events: readonly AheadEvent[]; currency: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.ahead;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  if (events.length === 0) return <p className="px-4 py-6 text-sm text-muted-foreground md:px-6">{copy.nothing}</p>;
  return (
    <section aria-labelledby="ahead-counted">
      <h2 id="ahead-counted" className="px-4 pb-2 pt-5 text-sm font-medium md:px-6">
        {copy.counted}
      </h2>
      <ul className="border-t">
        {events.map((event, index) => (
          <li
            key={`${event.date}-${event.id ?? event.label}-${index}`}
            className={`${COLUMNS} border-b py-2.5 text-sm ${event.kind === 'plan' ? 'bg-agent-soft' : ''}`}
          >
            <span className="tabular-nums text-muted-foreground">{formatDate(event.date)}</span>
            <span className="min-w-0">
              <span className="block truncate">
                <EventName event={event} />
              </span>
              <span className="block text-xs text-muted-foreground">{copy.why[event.kind]}</span>
            </span>
            <span className="text-right tabular-nums">{formatMoney(event.amount, currency)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function useTrying(forecast: Forecast) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.ahead;
  const [plan, setPlan] = useState<Plan | null>(null);
  const [late, setLate] = useState<Late | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const [unclear, setUnclear] = useState(false);
  const ask = useWhatIf();
  const say = (text: string) => {
    setUnclear(false);
    ask.mutate(text, {
      onSuccess: (idea) => {
        if (idea.kind === 'unclear') setUnclear(true);
        else if (idea.kind === 'late') setLate(idea);
        else {
          setPlan(idea);
          setFirst(idea.from);
        }
      },
      onError: (error) => toast.error(copy.failed, { description: error instanceof Error ? error.message : undefined }),
    });
  };
  const customer = largestCustomer(forecast.events);
  const lateBy = (): Late | null =>
    customer ? { kind: 'late', contactId: customer.contactId, customer: customer.name, days: LATE_DAYS, label: '' } : null;
  const reset = () => {
    setPlan(null);
    setLate(null);
    setUnclear(false);
  };
  return { plan, setPlan, late, setLate, first, unclear, say, busy: ask.isPending, customer, lateBy, reset };
}

function LookAhead({ forecast }: Readonly<{ forecast: Forecast }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.ahead;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const trying = useTrying(forecast);
  const { plan, late } = trying;
  const { balance, today, until, currency, keepAtLeast } = forecast;

  const events = inOrder([...payLate(forecast.events, late), ...planEvents(plan, until)], until);
  const days = balances(balance, today, until, events);
  const before = plan || late ? balances(balance, today, until, inOrder(forecast.events, until)) : null;
  const least = lowest(days);
  const amount = formatMoney(Math.abs(least.balance), currency);
  const result = verdict(least.balance, keepAtLeast);

  const say = {
    headline: before ? copy.tried[result] : copy.now[result],
    detail: [
      fill(least.balance < 0 ? copy.leastShort : copy.least, { date: formatDate(least.date), amount }),
      before ? fill(copy.without, { amount: formatMoney(lowest(before).balance, currency) }) : copy.basis,
      plan?.estimated ? copy.estimated : null,
    ]
      .filter(Boolean)
      .join(' '),
  };

  const mayAsk = isBooksAssistantAiAvailable();
  const starts: LeadAction[] = plan
    ? otherStarts(trying.first ?? plan.from, plan.from)
        .filter((from) => from <= until)
        .map((from) => ({ label: fill(copy.from, { date: formatDate(from) }), onSelect: () => trying.setPlan({ ...plan, from }), plain: true }))
    : [];
  const actions: LeadAction[] = [
    ...(mayAsk && !plan ? [{ label: copy.hire, onSelect: () => trying.say(copy.hireWords), plain: true }] : []),
    ...starts,
    ...(trying.customer && !late
      ? [{ label: fill(copy.whatIfLate, { customer: trying.customer.name }), onSelect: () => trying.setLate(trying.lateBy()), plain: true }]
      : []),
    ...(before ? [{ label: copy.reset, onSelect: trying.reset }] : []),
  ];

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto pb-80">
        <BalanceChart forecast={forecast} days={days} before={before} plan={plan} late={late} />
        <Counted events={events} currency={currency} />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center sm:bottom-6 [&>*]:pointer-events-auto">
        <LeadIsland
          headline={trying.unclear ? copy.unclear : say.headline}
          detail={trying.unclear ? copy.unclearDetail : say.detail}
          actions={actions}
          busy={trying.busy}
          onSay={mayAsk ? trying.say : undefined}
          sayPlaceholder={copy.placeholder}
        />
      </div>
    </>
  );
}

export default function LookAheadPage() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.ahead;
  useObjectPanelUrlSync('/weldbooks/today/ahead');
  const { formatDate, today } = useWeldbooksFormat();
  const query = useForecast(DAYS);

  if (!isBooksAssistantAvailable()) return <EditionUnavailablePage />;

  let body: ReactNode;
  if (query.data) {
    body = <LookAhead forecast={query.data} />;
  } else if (query.isError) {
    body = (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  } else {
    body = (
      <ScreenSkeleton className="space-y-6 p-6">
        <SectionCardSkeleton lines={6} />
        <SectionCardSkeleton lines={4} />
      </ScreenSkeleton>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex min-h-[53px] shrink-0 items-center gap-2.5 border-b px-4 py-2 md:px-6">
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon="weldbooks" className="size-6" />
        </span>
        <h1 className="min-w-0 truncate text-[15px] font-medium">{copy.title}</h1>
        <span className="truncate text-sm text-muted-foreground">
          {fill(copy.until, { date: formatDate(query.data?.until ?? addDays(today(), DAYS)) })}
        </span>
      </header>
      {body}
    </div>
  );
}
