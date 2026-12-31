/**
 * An AI summary of one open question, or of every open answer of the form when
 * `blockId` is null: an overview, themes with counts and example quotes, and
 * the sentiment. It says so when it was made from fewer responses than there
 * are now.
 */

import type { FormAiSummary } from '@weldsuite/app-api-client/schemas/weldforms';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { useAiSummary, useCreateAiSummary } from '@/hooks/queries/use-weldforms-results-queries';
import { useI18n } from '@/lib/i18n/provider';
import { ResultCard, ResultCardMessage, type ResultCardFrame } from './result-card';
import { percentOf } from './summary-cards';

/** Makes the summary, or makes it again. */
export function AiSummaryButton({ formId, blockId }: Readonly<{ formId: string; blockId: string | null }>) {
  const { t } = useI18n();
  const ta = t.weldformsResults.results.ai;
  const { data } = useAiSummary(formId, blockId);
  const create = useCreateAiSummary(formId);
  let label = data?.summary ? ta.regenerate : ta.generate;
  if (create.isPending) label = ta.generating;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={create.isPending}
      onClick={() => create.mutate(blockId, { onError: () => toast.error(ta.failed) })}
    >
      {label}
    </Button>
  );
}

export function AiSummaryBody({ formId, blockId }: Readonly<{ formId: string; blockId: string | null }>) {
  const { t, format } = useI18n();
  const ta = t.weldformsResults.results.ai;
  const { data, isLoading } = useAiSummary(formId, blockId);
  if (isLoading) return <InlineSpinner />;
  if (!data?.summary) return <ResultCardMessage>{ta.empty}</ResultCardMessage>;
  const { overview, themes, sentiment } = data.summary;
  return (
    <div className="@container space-y-5 text-sm">
      <div className="space-y-1.5">
        <p className="max-w-prose">{overview}</p>
        <p className="text-xs text-muted-foreground">
          {format(data.stale ? ta.staleHint : ta.basedOn, { count: data.responseCount })}
        </p>
      </div>
      {themes.length > 0 && (
        <ul className="grid gap-x-8 gap-y-5 @xl:grid-cols-2 @4xl:grid-cols-3" aria-label={ta.themes}>
          {themes.map((theme) => (
            <li key={theme.label} className="space-y-1">
              <p className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{theme.label}</span>
                <span className="tabular-nums text-muted-foreground">{theme.count}</span>
              </p>
              {theme.quotes.map((quote, index) => (
                <p key={`${index}:${quote}`} className="text-muted-foreground">
                  “{quote}”
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
      {sentiment && <Sentiment sentiment={sentiment} />}
    </div>
  );
}

type SentimentCounts = NonNullable<NonNullable<FormAiSummary['summary']>['sentiment']>;

/** How the answers sound: one bar in three parts, with the counts under it. */
function Sentiment({ sentiment }: Readonly<{ sentiment: SentimentCounts }>) {
  const { t, format } = useI18n();
  const { ai: ta, summary: ts } = t.weldformsResults.results;
  const total = sentiment.positive + sentiment.neutral + sentiment.negative;
  if (total === 0) return null;
  const parts = [
    { key: 'positive', label: ta.positive, count: sentiment.positive, color: 'bg-emerald-500' },
    { key: 'neutral', label: ta.neutral, count: sentiment.neutral, color: 'bg-muted-foreground/40' },
    { key: 'negative', label: ta.negative, count: sentiment.negative, color: 'bg-red-500' },
  ];
  return (
    <div className="max-w-prose space-y-2">
      <p className="font-medium">{ta.sentiment}</p>
      <div aria-hidden className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
        {parts.map(({ key, count, color }) => (
          <div key={key} className={color} style={{ width: `${percentOf(count, total)}%` }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        {parts.map(({ key, label, count, color }) => (
          <li key={key} className="flex items-center gap-1.5">
            <span aria-hidden className={`size-2 rounded-xs ${color}`} />
            {label} {format(ts.counts, { count, percent: percentOf(count, total) })}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The summary of all open answers together. */
export function FormAiSummaryCard({ formId, title, frame }: Readonly<{ formId: string; title: string; frame: ResultCardFrame }>) {
  return (
    <ResultCard title={title} frame={frame} actions={<AiSummaryButton formId={formId} blockId={null} />}>
      <AiSummaryBody formId={formId} blockId={null} />
    </ResultCard>
  );
}
