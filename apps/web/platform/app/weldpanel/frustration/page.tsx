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
 *   opens the recordings that show the signal there.
 *
 * All numbers come from the trends query; nothing here needs a recording.
 */

import { useMemo, useState, type ReactNode } from 'react';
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
    <AnalyticsListPage title={tf.title}>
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

/** A breakdown's rows as ranked bars, biggest first; pages and elements without a value are left out. */
function rankedRows(result: PanelTrendsResult | undefined, language: string) {
  return (result?.series ?? [])
    .filter((s) => s.breakdownValue && s.total > 0)
    .sort((a, b) => b.total - a.total)
    .map((s) => ({ key: s.breakdownValue as string, label: s.breakdownValue as string, value: s.total, display: formatNumber(s.total, language) }));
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

function Frustration({ project }: Readonly<{ project: PanelProjectDto }>) {
  const { t, language, format } = useI18n();
  const tf = t.weldpanel.observe.frustration;
  const tr = t.weldpanel.analytics.range;
  const router = useRouter();
  const canWatch = useCan('panel_recordings:read');
  const [range, setRange] = useDateRange();
  const [compare, setCompare] = useState(true);
  const [selected, setSelected] = useState<FrustrationKind>('rage');
  const [filters, setFilters] = useState<PanelFilter[]>([]);

  const overviewSpec = useMemo(
    () => trendsSpec(project.id, range, FRUSTRATION_TYPES.map((k) => FRUSTRATION_EVENTS[k]), filters, compare),
    [project.id, range, filters, compare],
  );
  const pagesSpec = useMemo(() => trendsSpec(project.id, range, [FRUSTRATION_EVENTS[selected]], filters, false, 'path'), [project.id, range, selected, filters]);
  const elementsSpec = useMemo(() => trendsSpec(project.id, range, [FRUSTRATION_EVENTS[selected]], filters, false, 'el_selector'), [project.id, range, selected, filters]);

  const overview = useWeldPanelTrends(overviewSpec);
  const pages = useWeldPanelTrends(pagesSpec);
  const elements = useWeldPanelTrends(elementsSpec, { enabled: HAS_ELEMENT[selected] });

  const result = overview.data?.result;
  const seriesOf = (kind: FrustrationKind) => result?.series.find((s) => s.seriesIndex === FRUSTRATION_TYPES.indexOf(kind));
  const interval = result?.interval ?? 'day';
  const span = result ? spanOf(result.range, language) : { current: '', previous: '' };

  const picked = seriesOf(selected);
  const points: PanelLinePoint[] = (picked?.points ?? []).map((point, i) => {
    const before = picked?.previous?.points[i];
    return {
      label: formatBucket(point.bucket, interval, language),
      bucket: point.bucket,
      value: point.value,
      previous: before?.value,
      previousLabel: before ? formatBucket(before.bucket, interval, language) : undefined,
    };
  });

  const figures = FRUSTRATION_TYPES.map((kind) => {
    const series = seriesOf(kind);
    const total = series?.total ?? 0;
    const before = series?.previous?.total;
    let note: ReactNode;
    if (compare && result) {
      note =
        relativeChange(total, before) === null ? (
          tf.noneBefore
        ) : (
          <span className="inline-flex items-center gap-1">
            <ChangeBadge current={total} previous={before} lowerIsBetter /> {t.weldpanel.analytics.overview.kpi.vsPrevious}
          </span>
        );
    }
    return { key: kind, label: tf.types[kind], value: formatNumber(total, language), note };
  });

  const toolbar = (
    <ListToolbar
      leading={
        <>
          <DateRangePicker value={range} onChange={setRange} align="start" />
          <ToolbarSelect
            label={tr.compareLabel}
            value={compare ? 'previous' : 'off'}
            options={[
              { value: 'previous', label: tr.comparePrevious },
              { value: 'off', label: tr.compareOff },
            ]}
            onValueChange={(choice) => setCompare(choice === 'previous')}
            display={compare ? tr.comparedToPrevious : tr.compareOff}
          />
          <FilterBuilder projectId={project.id} filters={filters} onChange={setFilters} />
        </>
      }
      actionButtons={
        canWatch ? (
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link href={frustrationHref(selected, { range, project: project.id })}>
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
            points={points}
            formatValue={(value) => formatNumber(value, language)}
            formatAxisValue={(value) => formatCompact(value, language)}
            loading={overview.isLoading}
            emptyText={tf.trendEmpty}
          />
          <FigureRow columns={5} items={figures} loading={overview.isLoading} />
        </>
      )}

      <div className={DASHBOARD_LIST_GRID}>
        <SignalList
          title={tf.topPages}
          rows={rankedRows(pages.data?.result, language)}
          loading={pages.isLoading}
          error={pages.error}
          onRetry={() => void pages.refetch()}
          emptyText={tf.emptyDescription}
          onSelect={canWatch ? (page) => router.push(frustrationHref(selected, { range, page, project: project.id })) : undefined}
          itemLabel={canWatch ? (page) => format(tf.watchPage, { value: page }) : undefined}
        />
        <SignalList
          title={tf.topElements}
          rows={HAS_ELEMENT[selected] ? rankedRows(elements.data?.result, language) : []}
          loading={HAS_ELEMENT[selected] && elements.isLoading}
          error={HAS_ELEMENT[selected] ? elements.error : undefined}
          onRetry={() => void elements.refetch()}
          emptyText={HAS_ELEMENT[selected] ? tf.emptyDescription : tf.elementsHint}
        />
      </div>
    </DashboardShell>
  );
}
