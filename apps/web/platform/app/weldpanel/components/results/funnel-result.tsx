/**
 * A funnel result: a bar per step with people, conversion from the previous
 * step and time to convert; between steps, how many dropped off, with links to
 * the recordings of those people (when the viewer may watch recordings). A
 * breakdown adds a comparison table. With `display: 'trends'` it shows the
 * conversion of the people who entered per bucket, with `'time_to_convert'`
 * how long converting took (median, 90th percentile, histogram).
 */

import { useState } from 'react';
import { Play } from 'lucide-react';
import {
  funnelDropOffRecordingsSearch,
  funnelStepRecordingsSearch,
  type PanelFunnelResult,
  type PanelFunnelSpec,
  type PanelFunnelStepResult,
  type PanelTimeToConvertStats,
} from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { ColumnBars } from '@weldsuite/ui/components/column-bars';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { FunnelChart } from '@weldsuite/ui/components/funnel-chart';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { cn } from '@weldsuite/ui/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { formatBucket, formatDuration, formatNumber, formatPercent } from '../../lib/format';
import { recordingsHref } from '../../lib/links';
import { PanelLineChart } from '../charts/panel-line-chart';
import { useDefinitionLabels } from '../definitions';

interface FunnelResultViewProps {
  result: PanelFunnelResult;
  spec: PanelFunnelSpec;
  projectId: string;
  /** The viewer has `panel_recordings:read`: show the "watch" links. */
  canWatch?: boolean;
  /** Dashboard tiles: no links, no breakdown table. */
  compact?: boolean;
}

/** A step's figures under the funnel chart: its name, people, conversion from the step before and time to get there. */
function StepRow({
  step,
  language,
}: Readonly<{
  step: PanelFunnelStepResult;
  language: string;
}>) {
  const { t } = useI18n();
  const tf = t.weldpanel.analytics.funnels;
  const tx = t.weldpanel.explore.funnels;
  const labels = useDefinitionLabels();
  const name = step.label && step.label !== step.event ? step.label : labels.event(step.event);
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="min-w-0 truncate text-sm font-medium">
          <span className="mr-2 text-muted-foreground">{step.index + 1}</span>
          {name}
          {step.optional && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{tx.optionalBadge}</span>}
        </p>
        <p className="text-sm tabular-nums text-muted-foreground">
          {tf.people.replace('{count}', formatNumber(step.count, language))}
          {step.index > 0 && <span> · {tf.fromPrevious.replace('{percent}', formatPercent(step.conversionFromPrevious, language))}</span>}
        </p>
      </div>
      {step.avgSecondsFromPrevious !== null && (
        <p className="text-xs text-muted-foreground">{tf.avgTimeValue.replace('{duration}', formatDuration(step.avgSecondsFromPrevious))}</p>
      )}
    </div>
  );
}

/** Conversion of the people who entered in each bucket. */
function FunnelTrendView({ result }: Readonly<{ result: PanelFunnelResult }>) {
  const { t, language } = useI18n();
  const tx = t.weldpanel.explore.funnels.trend;
  const trend = result.trend ?? [];
  if (trend.length === 0) return <EmptyText>{tx.none}</EmptyText>;
  const data = trend.map((p) => ({ label: formatBucket(p.bucket, result.interval ?? 'day', language), bucket: p.bucket, conversion: p.conversion }));
  return (
    <div className="grid gap-3">
      <PanelLineChart
        points={data.map((p) => ({ label: p.label, bucket: p.bucket, value: p.conversion }))}
        label={tx.conversion}
        compareLabel={t.weldpanel.analytics.common.previous}
        formatValue={(v) => formatPercent(v, language)}
        formatAxisValue={(v) => formatPercent(v, language, 0)}
      />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead />
              <TableHead className="text-right">{tx.entered}</TableHead>
              <TableHead className="text-right">{tx.converted}</TableHead>
              <TableHead className="text-right">{tx.conversion}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {trend.map((p) => (
              <TableRow key={p.bucket}>
                <TableCell>{formatBucket(p.bucket, result.interval ?? 'day', language)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatNumber(p.entered, language)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatNumber(p.converted, language)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatPercent(p.conversion, language)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function bucketLabel(from: number, to: number | null, labels: { range: string; openRange: string }): string {
  if (to === null) return labels.openRange.replace('{from}', formatDuration(from));
  return labels.range.replace('{from}', formatDuration(from)).replace('{to}', formatDuration(to));
}

/** A bucket's start for the column axis ("30s", "1m", "2h"; "3d+" for the last), where the full range doesn't fit. */
function bucketTick(from: number, to: number | null): string {
  const short = formatDuration(from).replace(/ 00[sm]$/, '');
  return to === null ? `${short}+` : short;
}

/** How long converting took: overall, or between two steps. */
function TimeToConvertView({ result }: Readonly<{ result: PanelFunnelResult }>) {
  const { t, language, format } = useI18n();
  const tx = t.weldpanel.explore.funnels.timeToConvert;
  const [scope, setScope] = useState('overall');
  const ttc = result.timeToConvert;
  if (!ttc) return <EmptyText>{tx.none}</EmptyText>;
  const stats: PanelTimeToConvertStats = scope === 'overall' ? ttc.overall : (ttc.steps.find((s) => String(s.index) === scope) ?? ttc.overall);
  const duration = (seconds: number | null) => (seconds === null ? '–' : formatDuration(seconds));
  const data = stats.histogram.map((b) => ({ label: bucketLabel(b.fromSeconds, b.toSeconds, tx), tick: bucketTick(b.fromSeconds, b.toSeconds), count: b.count }));

  return (
    <div className="grid gap-4">
      {ttc.steps.length > 1 && (
        <Select value={scope} onValueChange={setScope}>
          <SelectTrigger size="sm" className="h-8 w-auto min-w-48" aria-label={tx.scope}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="overall">{tx.overall}</SelectItem>
            {ttc.steps.map((s) => (
              <SelectItem key={s.index} value={String(s.index)}>
                {format(tx.step, { from: s.index, to: s.index + 1 })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <FigureRow
        columns={4}
        items={[
          { key: 'median', label: tx.median, value: duration(stats.medianSeconds) },
          { key: 'p90', label: tx.p90, value: duration(stats.p90Seconds) },
          { key: 'average', label: tx.average, value: duration(stats.avgSeconds) },
          { key: 'people', label: tx.people, value: formatNumber(stats.count, language), note: format(tx.converted, { count: formatNumber(stats.count, language) }) },
        ]}
      />
      {stats.count === 0 ? (
        <EmptyText>{tx.none}</EmptyText>
      ) : (
        <ColumnBars
          height={208}
          items={data.map((b, i) => ({ key: String(i), label: b.label, value: b.count, display: formatNumber(b.count, language), axisLabel: b.tick }))}
          valueLabel={tx.people}
          periodLabel={t.weldpanel.explore.funnels.display.time_to_convert}
          label={tx.people}
          formatAxis={(v) => formatNumber(v, language)}
        />
      )}
    </div>
  );
}

export function FunnelResultView({ result, spec, projectId, canWatch = false, compact = false }: Readonly<FunnelResultViewProps>) {
  const { t, language } = useI18n();
  const tf = t.weldpanel.analytics.funnels;
  const labels = useDefinitionLabels();

  if (spec.display === 'trends' || (spec.display === undefined && result.trend)) return <FunnelTrendView result={result} />;
  if (spec.display === 'time_to_convert' || (spec.display === undefined && result.timeToConvert)) return <TimeToConvertView result={result} />;

  // The result can briefly belong to an earlier spec (the query keeps the previous data while a
  // changed funnel loads): links built from a spec with other steps would point at the wrong
  // events or past its last step, so they wait until both agree.
  const watch = canWatch && !compact && spec.steps.length === result.steps.length;
  const stepName = (step: PanelFunnelStepResult) => (step.label && step.label !== step.event ? step.label : labels.event(step.event));

  return (
    <div className="grid gap-6">
      <FigureRow
        columns="auto"
        items={[
          {
            key: 'overall',
            label: tf.overall,
            value: formatPercent(result.overallConversion, language),
            note:
              result.steps.length > 1
                ? tf.overallHint.replace('{last}', formatNumber(result.steps[result.steps.length - 1]!.count, language)).replace('{first}', formatNumber(result.steps[0]!.count, language))
                : undefined,
          },
        ]}
      />

      <FunnelChart
        steps={result.steps.map((step) => ({ key: String(step.index), label: stepName(step), value: step.count, display: formatNumber(step.count, language) }))}
        formatPercent={(share) => formatPercent(share, language)}
        conversionLabel={(share) => tf.fromPrevious.replace('{percent}', formatPercent(share, language))}
      />

      <ol className="grid gap-1">
        {result.steps.map((step, index) => (
          <li key={step.index} className="grid gap-1">
            {index > 0 && (
              <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 py-1 pl-6 text-xs', step.droppedOff > 0 ? 'text-destructive' : 'text-muted-foreground')}>
                <span className="tabular-nums">{tf.droppedOff.replace('{count}', formatNumber(step.droppedOff, language))}</span>
                {watch && step.droppedOff > 0 && (
                  <Link
                    href={recordingsHref(funnelDropOffRecordingsSearch(spec, index, projectId))}
                    className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline"
                  >
                    <Play className="size-3" aria-hidden />
                    {tf.watch.droppedAt}
                  </Link>
                )}
              </div>
            )}
            <StepRow step={step} language={language} />
            {watch && step.count > 0 && (
              <Link
                href={recordingsHref(funnelStepRecordingsSearch(spec, index, projectId))}
                className="inline-flex items-center gap-1 pl-6 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                <Play className="size-3" aria-hidden />
                {tf.watch.completed}
              </Link>
            )}
          </li>
        ))}
      </ol>

      {!compact && result.breakdowns && (
        <div className="overflow-x-auto">
          {result.breakdowns.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tf.noBreakdownData}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.weldpanel.analytics.insights.columns.breakdown}</TableHead>
                  {result.steps.map((step) => (
                    <TableHead key={step.index} className="text-right">
                      {stepName(step)}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">{tf.table.overall}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.breakdowns.map((row) => (
                  <TableRow key={row.value}>
                    <TableCell className="max-w-48 truncate font-medium" title={row.value}>
                      {row.value === 'Other' ? t.weldpanel.analytics.common.other : row.value}
                    </TableCell>
                    {row.steps.map((step) => (
                      <TableCell key={step.index} className="text-right tabular-nums">
                        {formatNumber(step.count, language)}
                      </TableCell>
                    ))}
                    <TableCell className="text-right tabular-nums">{formatPercent(row.overallConversion, language)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}
    </div>
  );
}
