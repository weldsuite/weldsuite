/**
 * A sales pipeline from a `show_pipeline` spec: a row per stage in pipeline
 * order, headed as the CRM's pipeline board heads its columns
 * (`components/weldcrm/pipeline/stage-header.tsx`): the stage's colour
 * square, its name and its deal count in a chip. Then a thin bar for its
 * share (as WeldFlow draws progress) and its value, and a total under them.
 * The bars scale to the largest stage by value, or by deals when no stage has
 * a value. Clicking a stage asks about it.
 */

import type { PipelineStage, PipelineVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { cn } from '@/lib/utils';
import { formatValue } from './format';
import { appRowClass, RowOverlay } from './visual-rows';

export interface PipelineLabels {
  deals: (count: number) => string;
  total: string;
  askAbout: (label: string) => string;
}

/** Stage colours in pipeline order, as the CRM gives new pipelines; won is green and lost red wherever they are. */
const STAGE_COLOURS = ['bg-gray-400', 'bg-blue-500', 'bg-amber-500', 'bg-orange-500', 'bg-violet-500', 'bg-cyan-500', 'bg-pink-500'];

function stageColour(name: string, index: number): string {
  const word = name.trim().toLowerCase();
  if (['won', 'closed won', 'gewonnen'].includes(word)) return 'bg-emerald-500';
  if (['lost', 'closed lost', 'verloren'].includes(word)) return 'bg-red-500';
  return STAGE_COLOURS[index % STAGE_COLOURS.length];
}

function money(amount: number, currency: string | undefined, locale: string): string {
  return formatValue(
    amount,
    currency ? { style: 'currency', currency, decimals: 0 } : { style: 'number', decimals: 0 },
    locale,
  );
}

/** The stage header's deal-count chip. */
function CountChip({ count, label }: Readonly<{ count: number; label: string }>) {
  return (
    <span
      className="flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-[5px] border border-gray-200 bg-gray-100 px-1 font-mono text-[10px] text-gray-600 dark:border-border dark:bg-secondary dark:text-muted-foreground"
      title={label}
    >
      <span aria-hidden>{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

interface VisualPipelineProps {
  visual: PipelineVisual;
  labels: PipelineLabels;
  locale: string;
  onAsk?: (label: string, value?: string) => void;
}

export function VisualPipeline({ visual, labels, locale, onAsk }: Readonly<VisualPipelineProps>) {
  const hasAmounts = visual.stages.some((stage) => stage.amount !== undefined);
  const size = (stage: PipelineStage) => (hasAmounts ? (stage.amount ?? 0) : stage.count);
  const largest = Math.max(...visual.stages.map(size), 0);
  const totalDeals = visual.stages.reduce((sum, stage) => sum + stage.count, 0);
  const totalAmount = visual.stages.reduce((sum, stage) => sum + (stage.amount ?? 0), 0);
  const valueOf = (stage: PipelineStage) =>
    stage.amount === undefined ? labels.deals(stage.count) : money(stage.amount, visual.currency, locale);

  return (
    // The last row's bottom border would double the card's; the card clips it.
    <div className="@container -mb-px">
      {visual.stages.map((stage, i) => {
        const share = largest > 0 ? size(stage) / largest : 0;
        const value = valueOf(stage);
        const colour = stageColour(stage.name, i);
        return (
          <div key={`${stage.name}:${i}`} className={appRowClass(Boolean(onAsk))}>
            {onAsk && <RowOverlay label={labels.askAbout(stage.name)} onClick={() => onAsk(stage.name, value)} />}
            {/* Stage, as the board's column header */}
            <div className="flex w-[42%] min-w-0 shrink-0 items-center gap-2 @[30rem]:w-[200px]">
              <div className={cn('h-3 w-3 shrink-0 rounded', colour)} />
              <span className="truncate text-sm font-medium text-gray-900 dark:text-foreground">{stage.name}</span>
              <CountChip count={stage.count} label={labels.deals(stage.count)} />
            </div>
            {/* Its share */}
            <div className="h-[5px] min-w-0 flex-1 rounded-full bg-muted" aria-hidden>
              <div
                className={cn('h-[5px] rounded-full', colour)}
                style={{ width: `${Math.max(share * 100, share > 0 ? 2 : 0)}%` }}
              />
            </div>
            <span className="w-[84px] shrink-0 whitespace-nowrap text-right text-sm tabular-nums">{value}</span>
          </div>
        );
      })}
      {visual.stages.length > 1 && (
        <div className={cn(appRowClass(false), 'bg-muted/30')}>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="truncate text-sm font-medium text-gray-900 dark:text-foreground">{labels.total}</span>
            <CountChip count={totalDeals} label={labels.deals(totalDeals)} />
          </div>
          <span className="w-[84px] shrink-0 whitespace-nowrap text-right text-sm font-medium tabular-nums">
            {hasAmounts ? money(totalAmount, visual.currency, locale) : labels.deals(totalDeals)}
          </span>
        </div>
      )}
    </div>
  );
}
