import { useMemo } from 'react';
import { CircleCheckBig, Gauge, Loader, Timer, TrendingUp } from 'lucide-react';
import type { FlowReport } from '@weldsuite/app-api-client/schemas/flow-agile';
import { FLOW_REPORT_MAX_DAYS } from '@weldsuite/app-api-client/schemas/flow-agile';
import { AnalyticsRangePicker } from '@weldsuite/ui/components/analytics-range-picker';
import { EmptyState, EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { KpiCard, KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { ScatterChart } from '@weldsuite/ui/components/scatter-chart';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { StackedAreaChart } from '@weldsuite/ui/components/stacked-area-chart';
import { paletteColor } from '@weldsuite/ui/lib/chart-palette';
import { cn } from '@/lib/utils';
import { formatDay } from '@/components/analytics/analytics-format';
import { useAnalyticsRangeState } from '@/components/analytics/use-analytics-range-state';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useFlowReport, useProjectDelivery } from '@/hooks/queries/use-flow-agile-queries';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useParams } from '@/lib/router';
import {
  dayNumber,
  dayOf,
  dayPosition,
  flowBands,
  flowPeriod,
  FLOW_RANGES,
  itemsInProgress,
  type FlowRange,
} from '@/app/weldflow/lib/flow-report';
import { FlowProjectFlowReportBodySkeleton } from '@/app/weldflow/project/[projectId]/skeletons';
import { AnalyticsViewSwitch } from '../_components/analytics-view-switch';

const LEGEND = 'mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted-foreground';

/** "4.5 days", in the language. */
function useDays() {
  const { intlLocale } = useDateLocale();
  return useMemo(() => {
    const format = new Intl.NumberFormat(intlLocale, { style: 'unit', unit: 'day', unitDisplay: 'long', maximumFractionDigits: 1 });
    return (days: number) => format.format(days);
  }, [intlLocale]);
}

function GuideKey({ dotted, children }: Readonly<{ dotted?: boolean; children: string }>) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className={cn('w-4 border-t-2 border-muted-foreground', dotted ? 'border-dotted' : 'border-dashed')} />
      {children}
    </span>
  );
}

/** Every finished item by its day and its cycle time, with the lines half and 85% of the items stay under. */
function CycleTime({ report }: Readonly<{ report: FlowReport }>) {
  const { t, format } = useI18n();
  const { intlLocale } = useDateLocale();
  const days = useDays();
  const copy = t.flowAgileSprints.flow;
  const { items, summary } = report.cycleTime;
  const { p50, p85 } = summary;
  if (p50 === null || p85 === null) return <EmptyText>{copy.noCycleTime}</EmptyText>;
  return (
    <>
      <div className={LEGEND}>
        <GuideKey>{format(copy.halfWithin, { days: days(p50) })}</GuideKey>
        <GuideKey dotted>{format(copy.mostWithin, { days: days(p85) })}</GuideKey>
      </div>
      <ScatterChart
        points={items.map((item) => ({
          key: item.id,
          label: item.number === null ? item.title : `#${item.number} ${item.title}`,
          x: dayPosition(item.completedAt),
          y: item.days,
        }))}
        // The axis ends with the last day, so that day's items fall inside it.
        xDomain={[dayNumber(report.from), dayNumber(report.to) + 0.999]}
        guides={[
          { key: 'p50', value: p50 },
          { key: 'p85', value: p85, line: 'dotted' },
        ]}
        xLabel={copy.finishedOn}
        yLabel={copy.cycleTime}
        formatX={(day) => formatDay(intlLocale, dayOf(Math.floor(day)))}
        formatY={days}
        caption={copy.cycleTime}
      />
    </>
  );
}

/** How many items were in each stage per day, finished work at the bottom. */
function CumulativeFlow({ report }: Readonly<{ report: FlowReport }>) {
  const { t } = useI18n();
  const { intlLocale } = useDateLocale();
  const copy = t.flowAgileSprints.flow;
  const bands = useMemo(() => flowBands(report).map((band, i) => ({ ...band, color: band.color ?? paletteColor(i) })), [report]);
  if (bands.every((band) => band.values.every((count) => count === 0))) return <EmptyText>{copy.noItems}</EmptyText>;
  return (
    <>
      <div className={LEGEND}>
        {[...bands].reverse().map((band) => (
          <span key={band.key} className="inline-flex items-center gap-2">
            <span aria-hidden className="size-2.5 rounded-[2px]" style={{ backgroundColor: band.color }} />
            {band.label}
          </span>
        ))}
      </div>
      <StackedAreaChart
        periods={report.cumulativeFlow.days.map((day) => day.date)}
        series={bands}
        formatTick={(day) => formatDay(intlLocale, day)}
        totalLabel={copy.total}
        caption={copy.cumulativeFlow}
        className="h-72"
      />
    </>
  );
}

function FlowFigures({ report }: Readonly<{ report: FlowReport }>) {
  const { t, plural } = useI18n();
  const days = useDays();
  const copy = t.flowAgileSprints.flow;
  const { summary, withoutStart } = report.cycleTime;
  const time = (value: number | null) => (value === null ? copy.kpi.none : days(value));
  return (
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-4">
      <KpiGrid fit="container" className="gap-4 @[40rem]:grid-cols-2 @[60rem]:grid-cols-4">
        <KpiCard icon={Timer} label={copy.kpi.median} value={time(summary.p50)} hint={copy.kpi.medianHint} />
        <KpiCard icon={TrendingUp} label={copy.kpi.p85} value={time(summary.p85)} hint={copy.kpi.p85Hint} />
        <KpiCard
          icon={CircleCheckBig}
          label={copy.kpi.finished}
          value={summary.count + withoutStart}
          hint={withoutStart > 0 ? plural(withoutStart, copy.kpi.withoutStart) : undefined}
        />
        <KpiCard icon={Loader} label={copy.kpi.inProgress} value={itemsInProgress(report)} hint={copy.kpi.inProgressHint} />
      </KpiGrid>
      <SectionCard title={copy.cycleTime} description={copy.cycleTimeDescription}>
        <CycleTime report={report} />
      </SectionCard>
      <SectionCard title={copy.cumulativeFlow} description={copy.cumulativeFlowDescription}>
        <CumulativeFlow report={report} />
      </SectionCard>
    </div>
  );
}

/** Analytics, Flow: how long items take from started to done, and where work piles up, over a period. */
export default function FlowReportPage() {
  const { t, format } = useI18n();
  const copy = t.flowAgileSprints.flow;
  const params = useParams();
  const projectId = params.projectId as string;
  const delivery = useProjectDelivery(projectId);
  const { range, setRange } = useAnalyticsRangeState();
  const period = flowPeriod(range);
  const report = useFlowReport(projectId, period, delivery.available && !period.tooLong);

  useBreadcrumbs([
    { label: t.projects.title, href: '/weldflow' },
    { label: t.projects.analytics.projectAnalytics, href: `/weldflow/project/${projectId}/analytics` },
    { label: t.flowAgile.views.flow },
  ]);

  const presets = useMemo(
    () => (Object.keys(FLOW_RANGES) as FlowRange[]).map((value) => ({ value, label: t.analytics.ranges[value] })),
    [t],
  );

  let body;
  if (!delivery.isLoading && !delivery.available) body = <EmptyState icon={Gauge} title={copy.unavailable} />;
  else if (period.tooLong) body = <EmptyState icon={Gauge} title={format(copy.periodTooLong, { days: FLOW_REPORT_MAX_DAYS })} />;
  else if (report.isError) body = <ErrorState message={copy.loadFailed} onRetry={() => void report.refetch()} />;
  else if (report.data) body = <FlowFigures report={report.data} />;
  else body = <FlowProjectFlowReportBodySkeleton />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListToolbar
        wrapOnMobile
        leading={
          <>
            <AnalyticsViewSwitch projectId={projectId} />
            <AnalyticsRangePicker value={period.range} onValueChange={setRange} presets={presets} disabledDays={{ after: new Date() }} />
          </>
        }
        className="shrink-0 pt-2 pb-2"
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-8 md:px-4">{body}</div>
    </div>
  );
}
