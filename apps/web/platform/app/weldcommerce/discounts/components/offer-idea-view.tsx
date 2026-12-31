/**
 * One offer idea: what it earns at each option, what was counted with, and how
 * customers would see it. Nothing changes until the person presses Start.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import type { OfferIdea, OfferOption } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { AssistantDock } from '@/components/app-assistant/dock';
import { ProductThumbnail } from '@/components/objects/product/product-thumbnail';
import { LeadIsland } from '@/components/weldagent/work/lead-island';
import { useDismissOffer, useStartOffer } from '@/hooks/queries/use-commerce-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { amount, dayMonth, number } from '../../lib/assistant-format';
import { errorMessage, fill } from '../../lib/text';

export function ideaTitle(row: Pick<OfferIdea, 'reason' | 'units' | 'item'>, titles: Record<OfferIdea['reason'], string>): string {
  return fill(titles[row.reason], { units: number(row.units), name: row.item.name });
}

/** The whole percentage someone says, as "20% off"; `null` for one that is no offer here, like 12.5% or 120%. */
function percentIn(text: string): number | null {
  const sign = text.indexOf('%');
  if (sign < 0) return null;
  const said = text.slice(0, sign).trimEnd().split(/[^\d.,]+/).at(-1) ?? '';
  const value = Number(said.replace(',', '.'));
  return Number.isInteger(value) && value >= 1 && value <= 90 ? value : null;
}

/** The percentage proposed first: the best discount, else the first one. */
export function firstPercent(options: readonly OfferOption[]): number {
  const discounts = options.filter((option) => option.code === 'discount');
  return (discounts.find((option) => option.best) ?? discounts[0])?.percent ?? 10;
}

export function OfferIdeaView({
  idea,
  steps,
  onDone,
}: Readonly<{ idea: OfferIdea; steps: { index: number; total: number; onGo: (index: number) => void }; onDone: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.offers;
  const locale = getLocale();
  const canStart = useCan('discounts:create');
  const start = useStartOffer();
  const dismiss = useDismissOffer();
  const [percent, setPercent] = useState(() => firstPercent(idea.options));
  const [typing, setTyping] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const until = dayMonth(idea.until);
  const price = idea.options.find((option) => option.code === 'discount' && option.percent === percent)?.unitPrice ?? Math.round(idea.price * (100 - percent)) / 100;

  const startIt = () => {
    if (start.isPending) return;
    start.mutate(
      { id: idea.id, input: { percent, until: idea.until } },
      {
        onSuccess: () => {
          toast.success(copy.started);
          onDone();
        },
        onError: (error) => toast.error(errorMessage(error, t.weldcommerceAssistant.common.failed)),
      },
    );
  };

  const facts: Array<[string, string]> = [
    [copy.cost, idea.cost === null ? copy.noCost : amount(idea.cost, idea.currency)],
    [copy.perDay, number(Math.round(idea.perDay * 10) / 10)],
    [copy.neededPerDay, number(Math.round(idea.neededPerDay * 10) / 10)],
    ...(idea.earlier
      ? ([[fill(copy.earlier, { percent: idea.earlier.percent, name: idea.earlier.name }), fill(copy.earlierTimes, { times: number(idea.earlier.times) })]] as Array<[string, string]>)
      : []),
  ];

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-1">
        <h1 className="break-words text-[29px] font-medium leading-tight tracking-tight">{ideaTitle(idea, copy.ideaTitle)}</h1>
        <p className="text-sm text-muted-foreground">{fill(copy.ideaExplain[idea.reason], { date: until, left: number(idea.leftOver) })}</p>
      </header>

      <section aria-label={copy.options} className="grid gap-3 sm:grid-cols-3">
        {idea.options.map((option) => {
          const chosen = option.code === 'discount' && option.percent === percent;
          return (
            <button
              key={`${option.code}-${option.percent}`}
              type="button"
              aria-pressed={chosen}
              disabled={option.code === 'nothing'}
              onClick={() => setPercent(option.percent)}
              className={cn('rounded-2xl border bg-card p-4 text-left enabled:hover:bg-muted/40', chosen && 'border-agent-ink bg-agent-soft')}
            >
              <span className="flex items-center justify-between gap-2 text-sm font-medium">
                {option.code === 'nothing' ? copy.nothing : fill(copy.percentOff, { percent: option.percent, date: until })}
                {option.best ? <SoftBadge tone="success">{copy.best}</SoftBadge> : null}
              </span>
              <span className="mt-2 block text-[22px] font-medium tabular-nums">{amount(option.earned, idea.currency)}</span>
              <span className="block text-xs text-muted-foreground">{copy.earned}</span>
              <span className="mt-2 block text-[13px]">{fill(plural(option.sold, copy.sold, locale), { price: amount(option.unitPrice, idea.currency) })}</span>
              <span className="block text-[13px] text-muted-foreground">{plural(option.leftOver, copy.leftOver, locale)}</span>
            </button>
          );
        })}
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="space-y-2">
          <h2 className="text-sm font-medium">{copy.countsWith}</h2>
          <dl className="divide-y rounded-2xl border bg-card text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="space-y-2">
          <h2 className="text-sm font-medium">{copy.customersSee}</h2>
          <div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
            <ProductThumbnail url={idea.item.imageUrl} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{idea.item.name}</p>
              <p className="text-sm tabular-nums">
                <s className="mr-2 text-muted-foreground">{amount(idea.price, idea.currency)}</s>
                {amount(price, idea.currency)}
              </p>
              {idea.reason === 'expires' ? <p className="text-xs text-muted-foreground">{fill(copy.bestBefore, { date: until })}</p> : null}
            </div>
            <SoftBadge tone="danger">{fill(copy.badge, { percent })}</SoftBadge>
          </div>
        </section>
      </div>

      <AssistantDock>
        <LeadIsland
          headline={fill(copy.question, { percent, name: idea.item.name })}
          detail={said ?? fill(copy.questionDetail, { date: until })}
          actions={
            canStart
              ? [
                  { label: copy.start, onSelect: startIt },
                  { label: copy.other, onSelect: () => setTyping(true) },
                  {
                    label: copy.notNow,
                    plain: true,
                    onSelect: () =>
                      dismiss.mutate(idea.id, {
                        onSuccess: () => {
                          toast.success(copy.dismissed);
                          onDone();
                        },
                        onError: (error) => toast.error(errorMessage(error, t.weldcommerceAssistant.common.failed)),
                      }),
                  },
                ]
              : []
          }
          steps={steps}
          busy={start.isPending || dismiss.isPending}
          onSay={
            canStart
              ? (text) => {
                  const value = percentIn(text);
                  if (value !== null) {
                    setPercent(value);
                    setSaid(null);
                  } else {
                    setSaid(copy.sayNotUnderstood);
                  }
                }
              : undefined
          }
          sayPlaceholder={copy.say}
        >
          {typing ? (
            <div className="flex items-center gap-2">
              <Label htmlFor="offer-percent">{copy.percent}</Label>
              <Input
                id="offer-percent"
                type="number"
                min={1}
                max={90}
                inputMode="numeric"
                className="h-8 w-20"
                value={percent}
                onChange={(event) => {
                  const value = Math.trunc(Number(event.target.value));
                  if (value >= 1 && value <= 90) setPercent(value);
                }}
              />
              <Button type="button" variant="ghost" size="sm" onClick={() => setTyping(false)}>
                {t.weldcommerceAssistant.common.cancel}
              </Button>
            </div>
          ) : null}
        </LeadIsland>
      </AssistantDock>
    </div>
  );
}
