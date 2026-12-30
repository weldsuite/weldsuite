/**
 * Analytics as a question and its answer: the finding, the computed numbers, and
 * beside it what else can be asked. The questions by name work without AI.
 */
import { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { STASH_ANALYSES, type StashAnalysis, type StashAnswer } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { AnswerView } from '@/components/app-assistant/answer-view';
import { AskPanel } from '@/components/app-assistant/ask-panel';
import { AssistantComposer } from '@/components/app-assistant/composer';
import { isStashAssistantAiAvailable, useAskStash, useStashAssistantSettings } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useStashFormat } from '../assistant/format';
import { COLUMNS, cell, headline } from './answer-text';

function Answer({ answer }: Readonly<{ answer: StashAnswer }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.analytics;
  const format = useStashFormat();
  const settings = useStashAssistantSettings();
  const currency = answer.chart?.currency ?? settings.data?.currency ?? 'EUR';
  const columns = COLUMNS[answer.analysis] ?? [];
  const { title, sub } = headline(answer, currency, copy, format);
  const unit = answer.chart?.unit;
  const value = (amount: number) => (unit === 'money' ? format.money(amount, currency) : format.number(amount));
  const overTime = answer.chart?.points.every((point) => /^\d{4}-\d{2}-\d{2}$/.test(point.label)) ?? false;
  const causes: Record<string, string> = copy.cause;
  const figureNames: Record<string, string> = copy.figure;

  return (
    <AnswerView
      headline={title}
      subline={sub}
      chart={
        answer.chart && unit
          ? {
              data: answer.chart,
              title: overTime ? copy.chart.over : copy.chart.units[unit],
              valueLabel: copy.chart.units[unit],
              periodLabel: overTime ? copy.chart.when : copy.cols.name,
              formatValue: value,
              formatLabel: (label) => (overTime ? format.shortDay(label) : label),
            }
          : null
      }
      figures={answer.figures.flatMap((figure) => {
        const label = figureNames[figure.code];
        if (!label || figure.value === null) return [];
        const shown = typeof figure.value !== 'number' ? figure.value : figure.unit === 'money' ? format.money(figure.value, currency) : format.number(figure.value);
        return [{ key: figure.code, label, value: shown }];
      })}
      table={{
        caption: title,
        columns: [copy.cols.name, ...columns.map(([column]) => copy.cols[column])],
        rows: answer.rows.map((row) => ({
          id: row.id,
          name: row.name,
          detail: row.detail ? (causes[row.detail] ?? row.detail) : null,
          cells: columns.map(([, kind], index) => cell(row.values[index] ?? null, kind, currency, format)),
          marked: row.marked,
        })),
      }}
    />
  );
}

export function AskView() {
  const { t, language } = useI18n();
  const copy = t.weldstashAssistant.analytics;
  const { can, isLoading } = usePermissions();
  const ask = useAskStash();
  const ai = isStashAssistantAiAvailable();
  const [question, setQuestion] = useState<string | null>(null);

  if (!isLoading && !can('weldstash:analytics:read')) {
    return <EmptyState className="m-6 border-0" icon={BarChart3} title={t.weldstashAssistant.common.noAccessTitle} description={t.weldstashAssistant.common.noAccessText} />;
  }

  const byName = (analysis: StashAnalysis) => {
    setQuestion(copy.analyses[analysis]);
    ask.mutate({ analysis, locale: language });
  };
  const inWords = (text: string) => {
    setQuestion(text);
    ask.mutate({ question: text, locale: language });
  };
  const answer = ask.data;
  const suggested = answer?.next.length ? answer.next : STASH_ANALYSES.filter((analysis) => analysis !== answer?.analysis);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <div className="min-w-0 flex-1 p-4 sm:p-6 lg:overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-4">
          <div className="flex justify-end">
            <Button asChild variant="outline" size="sm">
              <Link href="/weldstash/analytics?view=figures">{copy.figures}</Link>
            </Button>
          </div>
          {ask.isPending ? (
            <div className="space-y-4">
              <Skeleton className="h-9 w-3/4" />
              <Skeleton className="h-60 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : answer ? (
            <Answer answer={answer} />
          ) : ask.isError ? (
            <ErrorState message={copy.failed} />
          ) : (
            <EmptyState icon={BarChart3} title={copy.pickTitle} description={copy.pickText} />
          )}
        </div>
      </div>
      <AskPanel
        className="lg:w-96 lg:shrink-0"
        title={copy.askPage}
        question={question}
        explanation={ask.isPending ? null : (answer?.explanation ?? null)}
        suggestionsTitle={copy.askAnother}
        suggestions={suggested.map((analysis) => ({ key: analysis, label: copy.analyses[analysis] }))}
        onSuggest={(key) => byName(key as StashAnalysis)}
        busy={ask.isPending}
        busyLabel={copy.making}
        error={ask.isError ? ask.error.message : null}
        composer={ai ? <AssistantComposer placeholder={copy.placeholder} isSending={ask.isPending} onSubmit={inWords} /> : undefined}
      />
    </div>
  );
}
