/**
 * The chart of one question: ranked bars for choices, columns for scores, a
 * ring for yes or no, the latest answers for open questions. The numbers are
 * worked out in `summary-cards.ts`.
 */

import { useState, type ReactNode } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { FigureRow, type FigureRowItem } from '@weldsuite/ui/components/figure-row';
import { RankedBars } from '@weldsuite/ui/components/ranked-bars';
import { AnalyticsChartView, type AnalyticsChartPoint } from '@/app/weldflow/analytics/_components/analytics-chart';
import { useI18n } from '@/lib/i18n/provider';
import { usePreferredDateTime } from '@/lib/i18n/use-preferred-date-time';
import { AiSummaryBody, AiSummaryButton } from './ai-summary';
import { ResultCard, ResultCardMessage, type ResultCardFrame } from './result-card';
import { isAiSummarisable, npsTone, type SummaryCardModel } from './summary-cards';

type Card<K extends SummaryCardModel['kind']> = Extract<SummaryCardModel, { kind: K }>;

interface QuestionCardProps {
  card: SummaryCardModel;
  title: string;
  formId: string;
  /** Whether summaries can be made on this install. */
  ai: boolean;
  /** Off once the charts are being arranged: they would replay their animation at every size. */
  animated: boolean;
  frame: ResultCardFrame;
}

export function QuestionCard({ card, title, formId, ai, animated, frame }: Readonly<QuestionCardProps>) {
  const { t, plural } = useI18n();
  const { summary: ts, ai: ta } = t.weldformsResults.results;
  // An open question shows its latest answers, or their summary.
  const [summarised, setSummarised] = useState(false);
  const canSummarise = ai && isAiSummarisable(card);
  const actions = canSummarise && (
    <div className="flex items-center gap-2">
      {summarised && <AiSummaryButton formId={formId} blockId={card.blockId} />}
      <Button type="button" variant="outline" size="sm" onClick={() => setSummarised(!summarised)}>
        {summarised ? ts.latestAnswers : ta.title}
      </Button>
    </div>
  );

  let body: ReactNode;
  if (card.answered === 0 && card.kind !== 'files') body = <ResultCardMessage>{ts.noAnswers}</ResultCardMessage>;
  else if (canSummarise && summarised) body = <AiSummaryBody formId={formId} blockId={card.blockId} />;
  else body = <QuestionBody card={card} title={title} animated={animated} />;

  return (
    <ResultCard title={title} description={plural(card.answered, ts.answered)} actions={actions} frame={frame}>
      {body}
    </ResultCard>
  );
}

function QuestionBody({ card, title, animated }: Readonly<{ card: SummaryCardModel; title: string; animated: boolean }>) {
  switch (card.kind) {
    case 'choice':
      return <Choices card={card} title={title} />;
    case 'numeric':
      return <Numbers card={card} title={title} animated={animated} />;
    case 'nps':
      return <PromoterScore card={card} title={title} animated={animated} />;
    case 'boolean':
      return <YesNo card={card} title={title} animated={animated} />;
    case 'text':
      return <AnswerList answers={card.latest} />;
    case 'matrix':
      return <Matrix card={card} title={title} />;
    case 'ranking':
      return <Ranking card={card} />;
    case 'files':
      return <Files count={card.files} />;
  }
}

function Choices({ card, title }: Readonly<{ card: Card<'choice'>; title: string }>) {
  const { t, format } = useI18n();
  const ts = t.weldformsResults.results.summary;
  const items = card.bars.map(({ id, label, count, percent }) => ({ key: id, label, value: count, display: format(ts.counts, { count, percent }) }));
  return (
    <div className="space-y-5">
      {/* In the form's order, which may mean something (from "never" to "always"). */}
      <RankedBars items={items} keepOrder formatShare={null} label={title} />
      {card.other > 0 && (
        <div className="space-y-3">
          <p className="text-sm font-medium">
            {ts.other} <span className="font-normal text-muted-foreground">({card.other})</span>
          </p>
          <AnswerList answers={card.otherLatest} />
        </div>
      )}
    </div>
  );
}

const round = (n: number) => Math.round(n * 100) / 100;
/** Answers are counted: nothing between two whole numbers on the axis. */
const wholeTick = (value: unknown) => (Number.isInteger(value) ? String(value) : '');
const plain = String;

/** Names a chart for assistive tech, with its values. */
const chartLabel = (title: string, points: readonly AnalyticsChartPoint[]) => {
  const values = points.map(({ label, value }) => `${label}: ${value}`);
  return `${title}: ${values.join(', ')}`;
};

/** Figures above the columns of every score that was given. */
function FiguresAndScores({
  figures,
  title,
  bars,
  animated,
}: Readonly<{ figures: FigureRowItem[]; title: string; bars: Card<'numeric'>['bars']; animated: boolean }>) {
  const { t } = useI18n();
  const points = bars.map(({ value, count }) => ({ label: String(value), value: count }));
  return (
    <div className="flex h-full flex-col gap-5">
      <FigureRow columns="auto" className="shrink-0 gap-x-10 gap-y-3" items={figures} />
      {points.length > 0 && (
        <figure aria-label={chartLabel(title, points)} className="m-0 min-h-32 flex-1">
          <AnalyticsChartView
            points={points}
            chartType="bar-multiple"
            color="var(--chart-1)"
            valueLabel={t.weldformsResults.results.summary.totalResponses}
            formatValue={plain}
            formatTick={wholeTick}
            animated={animated}
            className="h-full w-full"
          />
        </figure>
      )}
    </div>
  );
}

function Numbers({ card, title, animated }: Readonly<{ card: Card<'numeric'>; title: string; animated: boolean }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.results.summary;
  const dash = t.weldformsResults.common.noValue;
  const figures = [
    { key: 'average', label: ts.average, value: card.average === null ? dash : round(card.average) },
    { key: 'min', label: ts.min, value: card.min ?? dash },
    { key: 'max', label: ts.max, value: card.max ?? dash },
  ];
  return <FiguresAndScores figures={figures} title={title} bars={card.bars} animated={animated} />;
}

const NPS_TONES = { danger: 'destructive', warning: 'warning', success: undefined, neutral: undefined } as const;

function PromoterScore({ card, title, animated }: Readonly<{ card: Card<'nps'>; title: string; animated: boolean }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.results.summary;
  const figures = [
    {
      key: 'score',
      label: ts.nps.score,
      value: card.score === null ? t.weldformsResults.common.noValue : Math.round(card.score),
      tone: NPS_TONES[npsTone(card.score)],
    },
    // The people who recommend you first.
    ...card.segments.toReversed().map(({ id, count, percent }) => ({ key: id, label: ts.nps[id], value: count, note: `${percent}%` })),
  ];
  return <FiguresAndScores figures={figures} title={title} bars={card.bars} animated={animated} />;
}

/** The two figures, in the colours of the ring beside them. */
function YesNo({ card, title, animated }: Readonly<{ card: Card<'boolean'>; title: string; animated: boolean }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.results.summary;
  const parts = [
    { label: ts.yes, value: card.yes, percent: card.yesPercent, fill: 'var(--chart-1)' },
    { label: ts.no, value: card.no, percent: card.noPercent, fill: 'var(--chart-2)' },
  ];
  const figures = parts.map(({ label, value, percent, fill }) => ({
    key: label,
    label: (
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="size-2 shrink-0 rounded-xs" style={{ backgroundColor: fill }} />
        {label}
      </span>
    ),
    value,
    note: `${percent}%`,
  }));
  return (
    <div className="flex h-full gap-6">
      <FigureRow columns="auto" className="shrink-0 flex-col flex-nowrap gap-y-5" items={figures} />
      <figure aria-label={chartLabel(title, parts)} className="m-0 min-w-0 flex-1">
        <AnalyticsChartView
          points={parts}
          chartType="pie-donut"
          color="var(--chart-1)"
          valueLabel={ts.totalResponses}
          formatValue={plain}
          formatTick={wholeTick}
          animated={animated}
          className="h-full w-full"
        />
      </figure>
    </div>
  );
}

function AnswerList({ answers }: Readonly<{ answers: Card<'text'>['latest'] }>) {
  const { date } = usePreferredDateTime();
  return (
    <ul className="divide-y">
      {answers.map(({ responseId, value, submittedAt }) => (
        <li key={responseId} className="flex items-baseline justify-between gap-4 py-2.5 text-sm first:pt-0">
          <p className="min-w-0 break-words whitespace-pre-wrap">{value}</p>
          <time dateTime={submittedAt} className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {date(submittedAt)}
          </time>
        </li>
      ))}
    </ul>
  );
}

function Matrix({ card, title }: Readonly<{ card: Card<'matrix'>; title: string }>) {
  const { t, format } = useI18n();
  const ts = t.weldformsResults.results.summary;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={title}>
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th scope="col" className="py-2 pr-2 text-left font-normal">
              {ts.matrixRow}
            </th>
            {card.columns.map(({ id, label }) => (
              <th key={id} scope="col" className="p-2 text-center font-normal">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {card.rows.map((row) => (
            <tr key={row.id}>
              <th scope="row" className="py-2 pr-2 text-left font-normal">
                {row.label}
              </th>
              {row.cells.map((cell) => (
                <td key={cell.columnId} className="p-0.5 text-center">
                  <div
                    className="rounded-md px-2 py-1.5 tabular-nums"
                    style={{ backgroundColor: `color-mix(in oklab, var(--chart-1) ${Math.round(cell.intensity * 45)}%, transparent)` }}
                    title={format(ts.counts, { count: cell.count, percent: cell.percent })}
                  >
                    {cell.count}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Ranking({ card }: Readonly<{ card: Card<'ranking'> }>) {
  const { t, format } = useI18n();
  const ts = t.weldformsResults.results.summary;
  return (
    <ol>
      {card.choices.map((choice) => (
        <li key={choice.id} className="flex h-9 items-center gap-3 text-sm">
          <span className="w-5 shrink-0 text-muted-foreground tabular-nums">{choice.rank ?? '–'}</span>
          <span className="min-w-0 flex-1 truncate">{choice.label}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {choice.averageRank === null ? ts.notRanked : format(ts.averageRank, { rank: round(choice.averageRank) })}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Files({ count }: Readonly<{ count: number }>) {
  const { t, plural } = useI18n();
  return <p className="text-3xl font-semibold tracking-tight tabular-nums">{plural(count, t.weldformsResults.results.summary.files)}</p>;
}
