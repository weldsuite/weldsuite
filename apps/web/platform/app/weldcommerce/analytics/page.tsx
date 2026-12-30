/**
 * WeldCommerce → Analytics: a question and its answer. The numbers are computed
 * from the orders; the whole set of figures stays at `/weldcommerce/figures`.
 */
import { useState } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { COMMERCE_ANALYSES, type CommerceAnalysis, type CommerceAnswer } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import type { AskAssistantInput } from '@weldsuite/app-api-client/schemas/app-assistant';
import { AnswerView } from '@/components/app-assistant/answer-view';
import { AskPanel } from '@/components/app-assistant/ask-panel';
import { AssistantComposer } from '@/components/app-assistant/composer';
import { isCommerceAiAvailable, useCommerceAnswer } from '@/hooks/queries/use-commerce-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter, useSearchParams } from '@/lib/router';
import { CommerceAnalyticsSkeleton } from '@/app/weldcommerce/skeletons';
import { amount, dayMonth, number } from '../lib/assistant-format';
import type { AssistantCopy } from '../lib/assistant-text';
import { errorMessage, fill } from '../lib/text';

const MONEY_PARAMS = ['difference', 'value'];

function currencyOf(answer: CommerceAnswer): string {
  const fromParams = answer.params.currency;
  return answer.chart?.currency ?? (typeof fromParams === 'string' ? fromParams : 'EUR');
}

/** A number of the answer in its unit: money, a percentage or a plain count. */
function valueText(value: number, unit: string | undefined, currency: string): string {
  if (unit === 'money') return amount(value, currency);
  return unit === 'percent' ? `${Math.round(value)}%` : number(value);
}

/** What the headline's sentence says for one of its parameters. */
function paramText(key: string, value: string | number | null, currency: string): string {
  if (typeof value !== 'number') return value ?? '';
  return MONEY_PARAMS.includes(key) ? amount(Math.abs(value), currency) : number(Math.round(value));
}

export function headlineOf(answer: CommerceAnswer, copy: AssistantCopy['analytics']): string {
  const currency = currencyOf(answer);
  const values = Object.fromEntries(Object.entries(answer.params).map(([key, value]) => [key, paramText(key, value, currency)]));
  return fill(copy.findings[answer.finding], values);
}

/** The table's columns per analysis, after the name. Left out when the answer has another shape. */
/** What a row or a bar stands for: a day is written out, a name stays. */
const pointName = (label: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(label) ? dayMonth(label) : label);

function tableOf(answer: CommerceAnswer, copy: AssistantCopy['analytics']) {
  const columns = copy.columns[answer.analysis];
  if (answer.rows.length === 0 || answer.rows.some((row) => row.values.length !== columns.values.length)) return null;
  const currency = currencyOf(answer);
  return {
    caption: copy.analyses[answer.analysis],
    columns: [columns.name, ...columns.values.map((column) => column.label)],
    rows: answer.rows.map((row) => ({
      id: row.id,
      name: pointName(row.name),
      detail: row.detail,
      marked: row.marked,
      cells: row.values.map((value, index) => {
        if (typeof value !== 'number') return value ?? '—';
        return valueText(value, columns.values[index].unit, currency);
      }),
    })),
  };
}

export default function CommerceAnalyticsPage() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.analytics;
  const canRead = useCan('weldcommerce:analytics:read');
  const router = useRouter();
  const searchParams = useSearchParams();
  const [question, setQuestion] = useState<string | null>(null);
  const ai = isCommerceAiAvailable();

  const asked = COMMERCE_ANALYSES.find((analysis) => analysis === searchParams.get('ask')) ?? 'last_week';
  // Only what someone asked for is explained in words (that costs credits); opening the page shows the numbers.
  const explain = question !== null || searchParams.get('ask') !== null;
  const input: AskAssistantInput | null = canRead ? { ...(question ? { question } : { analysis: asked }), ...(explain ? { locale: getLocale() } : {}) } : null;
  const query = useCommerceAnswer(input);
  const answer = query.data;

  const pick = (analysis: CommerceAnalysis) => {
    setQuestion(null);
    router.replace(`/weldcommerce/analytics?ask=${analysis}`);
  };

  if (!canRead) {
    return (
      <div className="p-6">
        <EmptyState title={t.weldcommerceAssistant.common.noAccess} />
      </div>
    );
  }

  const next: readonly CommerceAnalysis[] = answer?.next.length ? answer.next : COMMERCE_ANALYSES.filter((analysis) => analysis !== answer?.analysis);
  const chart = answer?.chart
    ? {
        data: answer.chart,
        title: copy.analyses[answer.analysis],
        valueLabel: copy.units[answer.chart.unit],
        periodLabel: copy.period,
        formatValue: (value: number) => valueText(value, answer.chart?.unit, currencyOf(answer)),
        formatLabel: pointName,
      }
    : null;

  let body;
  if (query.isError) {
    body = <ErrorState message={errorMessage(query.error, copy.loadFailed)} onRetry={() => void query.refetch()} />;
  } else if (answer) {
    body = <AnswerView headline={headlineOf(answer, copy)} chart={chart} table={tableOf(answer, copy)} />;
  } else {
    body = <CommerceAnalyticsSkeleton />;
  }

  return (
    <div className="grid h-full min-h-0 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_22rem] lg:overflow-hidden">
      <div className="min-w-0 space-y-5 p-4 md:p-6 lg:overflow-y-auto">
        <div className="flex justify-end">
          <Button asChild variant="outline" size="sm">
            <Link href="/weldcommerce/figures">{copy.figures}</Link>
          </Button>
        </div>
        {body}
      </div>
      <AskPanel
        title={copy.title}
        question={question ?? (answer ? copy.analyses[answer.analysis] : null)}
        explanation={answer?.explanation ?? (ai ? null : copy.noAi)}
        suggestionsTitle={copy.alsoAsk}
        suggestions={next.map((analysis) => ({ key: analysis, label: copy.analyses[analysis] }))}
        onSuggest={(key) => pick(key as CommerceAnalysis)}
        busy={query.isFetching}
        busyLabel={t.weldcommerceAssistant.store.thinking}
        composer={ai ? <AssistantComposer placeholder={copy.ask} isSending={query.isFetching} onSubmit={setQuestion} /> : undefined}
      />
    </div>
  );
}
