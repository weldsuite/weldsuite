/**
 * Frustration: rage clicks, dead clicks, quick backs, excessive scrolling and
 * errors, laid out as the Overview (`DashboardShell`):
 *
 * - The bar under the header: the period, the comparison and the filters on
 *   the left, the way to the signal's recordings on the right.
 * - The headline chart: a signal picked in its title, its total next to the
 *   previous period's, and the line against the previous period.
 * - The five signals as figures, each with its change (a rise is red).
 * - The picked signal's pages and elements as ranked bars, two across; a page
 *   opens the recordings that show the signal there, an element the
 *   recordings where the signal happened on it.
 *
 * All numbers come from the trends query; nothing here needs a recording.
 */

import { useMemo, useState } from 'react';
import { PlayCircle } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { PanelDateRange, PanelFilter, PanelTrendsResult, PanelTrendsSpec } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import type { PanelProjectDto } from '@weldsuite/app-api-client/schemas/weldpanel';
import { Button } from '@weldsuite/ui/components/button';
import { ChartSection } from '@weldsuite/ui/components/chart-section';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { RankedBars, RankedBarsColumnHeadings } from '@weldsuite/ui/components/ranked-bars';
import { ToolbarSelect } from '@weldsuite/ui/components/toolbar-select';
import { useWeldPanelTrends } from '@/hooks/queries/use-weldpanel-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { AnalyticsListPage } from '../components/analytics-page';
import { HeadlineChart } from '../components/charts/headline-chart';
import type { PanelLinePoint } from '../components/charts/panel-line-chart';
import { DASHBOARD_LIST_GRID, DashboardShell } from '../components/dashboard-shell';
import { DateRangePicker } from '../components/date-range-picker';
import { PanelDefinitionsProvider } from '../components/definitions';
import { FilterBuilder } from '../components/filter-builder';
import { QueryErrorState } from '../components/query-error-state';
import { ChangeBadge } from '../components/results/trends-result';
import { spanOf } from '../components/results/web-result';
import { browserTimezone, defaultInterval, useDateRange } from '../lib/date-range';
import { formatBucket, formatCompact, formatNumber, relativeChange } from '../lib/format';
import { frustrationHref } from '../lib/observe-links';
import { PanelOverviewSkeleton } from '../skeletons';

export const FRUSTRATION_TYPES = ['rage', 'dead', 'quickback', 'excessive_scroll', 'errors'] as const;
export type FrustrationKind = (typeof FRUSTRATION_TYPES)[number];

export const FRUSTRATION_EVENTS: Record<FrustrationKind, string> = {
  rage: '$rageclick',
  dead: '$deadclick',
  quickback: '$quickback',
  excessive_scroll: '$excessivescroll',
  errors: '$exception',
};

/** Only click-based signals carry the element that was clicked. */
const HAS_ELEMENT: Record<FrustrationKind, boolean> = { rage: true, dead: true, quickback: false, excessive_scroll: false, errors: false };

export default function FrustrationPage() {
  const { t } = useI18n();
  const tf = t.weldpanel.observe.frustration;
  return (
    <AnalyticsListPage title={tf.title} skeleton={<PanelOverviewSkeleton />}>
      {(project) => (
        <PanelDefinitionsProvider key={project.id} projectId={project.id}>
          <Frustration project={project} />
        </PanelDefinitionsProvider>
      )}
    </AnalyticsListPage>
  );
}

function trendsSpec(projectId: string, range: PanelDateRange, events: string[], filters: PanelFilter[], compare: boolean, breakdown?: 'path' | 'el_selector'): PanelTrendsSpec {
  return {
    kind: 'trends',
    projectId,
    dateRange: range,
    timezone: browserTimezone(),
    interval: defaultInterval(range),
    series: events.map((event) => ({ event, math: 'total' as const, filters: [] })),
    breakdown: breakdown ? { source: 'column', field: breakdown, limit: 10 } : undefined,
    // Only the signals compare with the period before (the figures' change and the chart's dashed line).
    compare: breakdown === undefined && compare,
    filters,
  };
}

/** The breakdown's bucket for everything past the top ten (the backend's `OTHER_LABEL`). */
const OTHER = 'Other';

/**
 * A breakdown's rows as ranked bars, biggest first; pages and elements without
 * a value are left out. The "Other" row is named in the member's language and
 * opens nothing, as it stands for many pages or elements.
 */
function rankedRows(result: PanelTrendsResult | undefined, language: string, otherLabel: string) {
  return (result?.series ?? [])
    .filter((s) => s.breakdownValue && s.total > 0)
    .sort((a, b) => b.total - a.total)
    .map((s) => {
      const value = s.breakdownValue as string;
      const other = value === OTHER;
      return { key: value, label: other ? otherLabel : value, value: s.total, display: formatNumber(s.total, language), selectable: !other };
    });
}

interface SignalListProps {
  title: string;
  rows: ReturnType<typeof rankedRows>;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  emptyText: string;
  onSelect?: (value: string) => void;
  itemLabel?: (value: string) => string;
}

/** One list under the figures, as the Overview's: a title, the count's heading, the rows as ranked bars. */
function SignalList({ title, rows, loading, error, onRetry, emptyText, onSelect, itemLabel }: Readonly<SignalListProps>) {
  const { t } = useI18n();
  const columns = { value: t.weldpanel.observe.frustration.count };
  return (
    <ChartSection title={title} actions={<RankedBarsColumnHeadings columns={columns} />}>
      {error ? (
        <QueryErrorState error={error} onRetry={onRetry} />
      ) : (
        <RankedBars
          items={rows}
          columns={columns}
          hideHeadings
          loading={loading}
          emptyText={emptyText}
          onSelect={onSelect ? (item) => onSelect(item.key) : undefined}
          itemLabel={itemLabel ? (item) => itemLabel(item.label) : undefined}
          label={title}
        />
      )}
    </ChartSection>
  );
}

type TrendsSeries = PanelTrendsResult['series'][number];

/** A signal's line in the overview result: the series at its place in `FRUSTRATION_TYPES`. */
function seriesOf(result: PanelTrendsResult | undefined, kind: FrustrationKind): TrendsSeries | undefined {
  return result?.series.find((s) => s.seriesIndex === FRUSTRATION_TYPES.indexOf(kind));
}

/** The headline's points: each bucket with the same bucket of the period before, when it compares. */
function headlinePoints(series: TrendsSeries | undefined, interval: PanelTrendsResult['interval'], language: string): PanelLinePoint[] {
  return (series?.points ?? []).map((point, i) => {
    const before = series?.previous?.points[i];
    return {
      label: formatBucket(point.bucket, interval, language),
      bucket: point.bucket,
      value: point.value,
      previous: before?.value,
      previousLabel: before ? formatBucket(before.bucket, interval, language) : undefined,
    };
  });
}

/** Under a figure: its change against the period before (a rise is bad news), or that there was none then. */
function ChangeNote({ current, previous }: Readonly<{ current: number; previous: number | undefined }>) {
  const { t } = useI18n();
  if (relativeChange(current, previous) === null) return <>{t.weldpanel.observe.frustration.noneBefore}</>;
  return (
    <span className="inline-flex items-center gap-1">
      <ChangeBadge current={current} previous={previous} lowerIsBetter /> {t.weldpanel.analytics.overview.kpi.vsPrevious}
    </span>
  );
}

/** The five signals as figures, each with its change while the page compares. */
function SignalFigures({ result, compare, loading }: Readonly<{ result: PanelTrendsResult | undefined; compare: boolean; loading: boolean }>) {
  const { t, language } = useI18n();
  const tf = t.weldpanel.observe.frustration;
  const items = FRUSTRATION_TYPES.map((kind) => {
    const series = seriesOf(result, kind);
    const total = series?.total ?? 0;
    const note = compare && result ? <ChangeNote current={total} previous={series?.previous?.total} /> : undefined;
    return { key: kind, label: tf.types[kind], value: formatNumber(total, language), note };
  });
  return <FigureRow columns={5} items={items} loading={loading} />;
}

interface FrustrationToolbarProps {
  projectId: string;
  range: PanelDateRange;
  onRangeChange: (range: PanelDateRange) => void;
  compare: boolean;
  onCompareChange: (compare: boolean) => void;
  filters: PanelFilter[];
  onFiltersChange: (filters: PanelFilter[]) => void;
  /** The signal whose recordings *Watch recordings* opens. */
  selected: FrustrationKind;
}

/** The bar under the header: the period, the comparison and the filters, then the way to the recordings. */
function FrustrationToolbar({ projectId, range, onRangeChange, compare, onCompareChange, filters, onFiltersChange, selected }: Readonly<FrustrationToolbarProps>) {
  const { t } = useI18n();
  const tf = t.weldpanel.observe.frustration;
  const tr = t.weldpanel.analytics.range;
  const canWatch = useCan('panel_recordings:read');
  return (
    <ListToolbar
      wrapOnMobile
      leading={
        <>
          <DateRangePicker value={range} onChange={onRangeChange} align="start" />
          <ToolbarSelect
            label={tr.compareLabel}
            value={compare ? 'previous' : 'off'}
            options={[
              { value: 'previous', label: tr.comparePrevious },
              { value: 'off', label: tr.compareOff },
            ]}
            onValueChange={(choice) => onCompareChange(choice === 'previous')}
            display={compare ? tr.comparedToPrevious : tr.compareOff}
          />
          <FilterBuilder projectId={projectId} filters={filters} onChange={onFiltersChange} />
        </>
      }
      actionButtons={
        canWatch ? (
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link href={frustrationHref(selected, { range, project: projectId })}>
              <PlayCircle />
              {tf.watch}
            </Link>
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{tf.noRecordingsPermission}</p>
        )
      }
    />
  );
}

interface SignalListsProps {
  projectId: string;
  range: PanelDateRange;
  filters: PanelFilter[];
  selected: FrustrationKind;
}

/**
 * The picked signal's pages and elements, two across. A page opens the
 * recordings that show the signal there, an element the recordings where the
 * signal happened on it.
 */
function SignalLists({ projectId, range, filters, selected }: Readonly<SignalListsProps>) {
  const { t, language, format } = useI18n();
  const tf = t.weldpanel.observe.frustration;
  const other = t.weldpanel.analytics.common.other;
  const router = useRouter();
  const canWatch = useCan('panel_recordings:read');
  const hasElement = HAS_ELEMENT[selected];
  const pagesSpec = useMemo(() => trendsSpec(projectId, range, [FRUSTRATION_EVENTS[selected]], filters, false, 'path'), [projectId, range, selected, filters]);
  const elementsSpec = useMemo(() => trendsSpec(projectId, range, [FRUSTRATION_EVENTS[selected]], filters, false, 'el_selector'), [projectId, range, selected, filters]);
  const pages = useWeldPanelTrends(pagesSpec);
  const elements = useWeldPanelTrends(elementsSpec, { enabled: hasElement });

  return (
    <div className={DASHBOARD_LIST_GRID}>
      <SignalList
        title={tf.topPages}
        rows={rankedRows(pages.data?.result, language, other)}
        loading={pages.isLoading}
        error={pages.error}
        onRetry={() => void pages.refetch()}
        emptyText={tf.emptyDescription}
        onSelect={canWatch ? (page) => router.push(frustrationHref(selected, { range, page, project: projectId })) : undefined}
        itemLabel={canWatch ? (page) => format(tf.watchPage, { value: page }) : undefined}
      />
      {hasElement ? (
        <SignalList
          title={tf.topElements}
          rows={rankedRows(elements.data?.result, language, other)}
          loading={elements.isLoading}
          error={elements.error}
          onRetry={() => void elements.refetch()}
          emptyText={tf.emptyDescription}
          onSelect={canWatch ? (element) => router.push(frustrationHref(selected, { range, element, project: projectId })) : undefined}
          itemLabel={canWatch ? (element) => format(tf.watchElement, { value: element }) : undefined}
        />
      ) : (
        // Only clicks carry the element clicked; the others say so instead of looking empty.
        <SignalList title={tf.topElements} rows={[]} loading={false} error={undefined} onRetry={() => undefined} emptyText={tf.elementsHint} />
      )}
    </div>
  );
}

function Frustration({ project }: Readonly<{ project: PanelProjectDto }>) {
  const { t, language } = useI18n();
  const tf = t.weldpanel.observe.frustration;
  const [range, setRange] = useDateRange();
  const [compare, setCompare] = useState(true);
  const [selected, setSelected] = useState<FrustrationKind>('rage');
  const [filters, setFilters] = useState<PanelFilter[]>([]);

  const overviewSpec = useMemo(
    () => trendsSpec(project.id, range, FRUSTRATION_TYPES.map((k) => FRUSTRATION_EVENTS[k]), filters, compare),
    [project.id, range, filters, compare],
  );
  const overview = useWeldPanelTrends(overviewSpec);

  const result = overview.data?.result;
  const span = result ? spanOf(result.range, language) : { current: '', previous: '' };
  const picked = seriesOf(result, selected);

  const toolbar = (
    <FrustrationToolbar
      projectId={project.id}
      range={range}
      onRangeChange={setRange}
      compare={compare}
      onCompareChange={setCompare}
      filters={filters}
      onFiltersChange={setFilters}
      selected={selected}
    />
  );

  return (
    <DashboardShell title={tf.title} toolbar={toolbar}>
      {overview.error ? (
        <QueryErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          {/* The picked signal's note says what it counts, where the Overview names the period: the date picker already does. */}
          <HeadlineChart
            metrics={FRUSTRATION_TYPES.map((kind) => ({ value: kind, label: tf.types[kind] }))}
            metric={selected}
            onMetricChange={setSelected}
            value={formatNumber(picked?.total ?? 0, language)}
            note={tf.typeHelp[selected]}
            previous={compare && picked?.previous ? { value: formatNumber(picked.previous.total, language), note: span.previous } : null}
            points={headlinePoints(picked, result?.interval ?? 'day', language)}
            formatValue={(value) => formatNumber(value, language)}
            formatAxisValue={(value) => formatCompact(value, language)}
            loading={overview.isLoading}
            emptyText={tf.trendEmpty}
          />
          <SignalFigures result={result} compare={compare} loading={overview.isLoading} />
        </>
      )}

      <SignalLists projectId={project.id} range={range} filters={filters} selected={selected} />
    </DashboardShell>
  );
}
