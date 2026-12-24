
import { useMemo, useState } from 'react';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { Link } from '@/lib/router';
import { ChevronLeft, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client';
import { useCan } from '@weldsuite/permissions/react';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@weldsuite/ui/components/button';
import { CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { cn } from '@/lib/utils';

// Type definitions (previously imported from actions)
export interface AnalyticsReport {
  id: string;
  title: string;
  description?: string;
  chartCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsChart {
  id: string;
  reportId: string;
  title: string;
  description?: string;
  chartType: string;
  entity: string;
  metric: string;
  color: string;
  timeRange?: string;
  groupBy?: string;
  aggregation?: string;
  sortOrder?: string;
  limit?: number;
  smoothCurve?: boolean;
  fillArea?: boolean;
  showDataLabels?: boolean;
  showLegend?: boolean;
  layout?: StoredChartLayout | null;
}
import type { ChartDataPoint } from '@/app/weldflow/lib/api-client';
import {
  useDeleteProjectAnalyticsChart,
  useDuplicateProjectAnalyticsChart,
  useProjectAnalyticsChartsData,
  useUpdateProjectAnalyticsChartLayouts,
} from '@/hooks/queries/use-projects-queries';
import { AnalyticsChartView } from '../../_components/analytics-chart';
import { ChartArrangeMenu } from '../../_components/chart-arrange-menu';
import { CHART_DRAG_HANDLE, ReportChartGrid } from '../../_components/report-chart-grid';
import { insertCopy, placeCharts, sameLayout, toStoredLayout, type ChartBox, type StoredChartLayout } from '../../lib/chart-layout';

interface ReportViewClientProps {
  report: AnalyticsReport;
  charts: AnalyticsChart[];
}

export function ReportViewClient({ report, charts }: Readonly<ReportViewClientProps>) {
  const { t } = useI18n();
  useBreadcrumbs([
    { label: t.projects.title, href: '/weldflow' },
    { label: t.projects.analytics.title, href: '/weldflow/analytics' },
    { label: report.title },
  ]);

  const configs = useMemo(
    () =>
      charts.map((chart) => ({
        chartId: chart.id,
        entity: chart.entity,
        metric: chart.metric,
        timeRange: chart.timeRange || 'last_30_days',
        groupBy: chart.groupBy || 'day',
        aggregation: chart.aggregation || 'sum',
        sortOrder: chart.sortOrder || 'asc',
        limit: chart.limit || undefined,
      })),
    [charts],
  );
  const { data: chartData = {}, isLoading, isPlaceholderData, isError, refetch } = useProjectAnalyticsChartsData(report.id, configs);

  const canEdit = useCan('projects:update');
  const canDuplicate = useCan('projects:create');
  const canDelete = useCan('projects:delete');
  const updateLayouts = useUpdateProjectAnalyticsChartLayouts();
  const duplicateChart = useDuplicateProjectAnalyticsChart();
  const deleteChart = useDeleteProjectAnalyticsChart();
  const [deleting, setDeleting] = useState<AnalyticsChart | null>(null);
  // Apart from `deleting`, so the dialog still names the chart while it closes.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const saved = useMemo(() => placeCharts(charts), [charts]);
  // The positions being edited; null outside edit mode.
  const [draft, setDraft] = useState<ChartBox[] | null>(null);
  const editing = draft !== null && charts.length > 0;
  // The charts animate when the page opens. From the first edit on they are drawn at once: they would replay it at every size.
  const [animated, setAnimated] = useState(true);
  const boxes = useMemo(() => {
    if (!draft) return saved;
    // A chart added or removed elsewhere in the meantime joins or leaves the draft.
    const edited = new Map(draft.map((box) => [box.id, toStoredLayout(box)]));
    return placeCharts(charts.map(({ id, layout }) => ({ id, layout: edited.get(id) ?? layout })));
  }, [draft, saved, charts]);
  const changed = editing && !sameLayout(boxes, saved);
  const chartsById = useMemo(() => new Map(charts.map((chart) => [chart.id, chart])), [charts]);
  // Read out after a change from a chart's menu; `count` makes a repeated change read out again.
  const [announcement, setAnnouncement] = useState({ text: '', count: 0 });

  const startEditing = () => {
    setAnimated(false);
    setDraft(saved);
  };

  const announce = (chart: AnalyticsChart, action: string) =>
    setAnnouncement(({ count }) => ({ text: `${chart.title}: ${action}`, count: count + 1 }));

  const showError = (error: unknown) => {
    console.error('Failed to change the report:', error);
    // Only the report's owner or an admin may change it: the API says so.
    toast.error(isApiError(error) && error.status === 403 ? error.message : t.projects.analyticsReports.reportUpdateFailed);
  };

  const duplicate = async (chart: AnalyticsChart) => {
    try {
      const { data } = await duplicateChart.mutateAsync({ reportId: report.id, chartId: chart.id });
      // From the latest draft: charts can be moved while the copy is made.
      setDraft((latest) => latest && insertCopy(latest, chart.id, data.id));
      announce(chart, t.projects.analyticsReports.duplicateChart);
    } catch (error) {
      showError(error);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteChart.mutateAsync({ reportId: report.id, chartId: deleting.id });
      announce(deleting, t.projects.analyticsReports.deleteChart);
    } catch (error) {
      showError(error);
    }
    setConfirmOpen(false);
  };

  const saveLayout = async () => {
    try {
      await updateLayouts.mutateAsync({
        reportId: report.id,
        layouts: boxes.map((box) => ({ chartId: box.id, layout: toStoredLayout(box) })),
      });
      setDraft(null);
    } catch (error) {
      showError(error);
    }
  };

  const renderChart = (chart: AnalyticsChart, data: ChartDataPoint[]) => {
    if (data.length === 0) {
      return (
        <div className="flex h-full items-center justify-center text-muted-foreground">{t.projects.analyticsReports.noDataAvailable}</div>
      );
    }
    return (
      <AnalyticsChartView
        points={data}
        chartType={chart.chartType}
        metric={chart.metric}
        color={chart.color}
        showLegend={chart.showLegend}
        animated={animated}
        smoothCurve={chart.smoothCurve}
        fillArea={chart.fillArea}
        showDataLabels={chart.showDataLabels}
        className="h-full w-full"
      />
    );
  };

  const renderCard = (id: string) => {
    const chart = chartsById.get(id);
    if (!chart) return null;
    // A chart that was just added waits for its data while the others keep theirs.
    const loading = isLoading || (isPlaceholderData && !chartData[id]);
    return (
      <div className="flex h-full flex-col gap-6 overflow-hidden pb-6">
        <CardHeader className={cn('gap-0 px-0', editing && `${CHART_DRAG_HANDLE} cursor-grab touch-none select-none active:cursor-grabbing`)}>
          <CardTitle className="text-base leading-5">{chart.title}</CardTitle>
          {chart.description && <CardDescription>{chart.description}</CardDescription>}
          {editing && (
            <CardAction>
              <ChartArrangeMenu
                chart={chart}
                boxes={boxes}
                onArrange={(next, action) => {
                  setDraft(next);
                  announce(chart, action);
                }}
                onDuplicate={canDuplicate ? () => void duplicate(chart) : undefined}
                onDelete={
                  canDelete
                    ? () => {
                        setDeleting(chart);
                        setConfirmOpen(true);
                      }
                    : undefined
                }
              />
            </CardAction>
          )}
        </CardHeader>
        <CardContent className={cn('min-h-0 flex-1 px-0', editing && 'pointer-events-none')}>
          {loading && <PageLoader fullScreen={false} />}
          {isError && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center" role="alert">
              <p className="text-sm text-muted-foreground">{t.projects.analyticsReports.chartsLoadFailed}</p>
              <Button variant="outline" size="sm" onClick={() => void refetch()}>
                {t.projects.analyticsReports.retry}
              </Button>
            </div>
          )}
          {!loading && !isError && renderChart(chart, chartData[chart.id] ?? [])}
        </CardContent>
      </div>
    );
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="-mx-3 md:-mx-4 -mt-3 md:-mt-4">
        <div className="flex items-center justify-between gap-4 px-3 md:px-4 h-[53px] border-b border-border pt-2 pb-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0 flex-shrink-0" asChild>
              <Link href="/weldflow/analytics">
                <ChevronLeft className="h-4 w-4" />
              </Link>
            </Button>
            <h1 className="text-sm font-medium truncate">{report.title}</h1>
            {(editing || report.description) && (
              <p className="hidden md:block text-sm text-muted-foreground truncate">
                {editing ? t.projects.analyticsReports.editModeActive : report.description}
              </p>
            )}
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            {editing ? (
              <>
                <Button variant="outline" size="sm" disabled={updateLayouts.isPending} onClick={() => setDraft(null)}>
                  {t.projects.analyticsReports.cancel}
                </Button>
                <Button size="sm" disabled={!changed || updateLayouts.isPending} onClick={() => void saveLayout()}>
                  {updateLayouts.isPending ? t.projects.analyticsReports.savingLayout : t.projects.analyticsReports.saveLayout}
                </Button>
              </>
            ) : (
              <>
                {canEdit && charts.length > 0 && (
                  <Button variant="outline" size="sm" className="hidden shadow-none md:inline-flex" onClick={startEditing}>
                    {t.projects.analyticsReports.editLayout}
                  </Button>
                )}
                <Button variant="outline" size="sm" className="h-8 shadow-none" asChild>
                  <Link href={`/weldflow/analytics/builder?reportId=${report.id}`}>
                    {t.projects.analyticsReports.configure}
                  </Link>
                </Button>
                <Button size="sm" className="h-8" asChild>
                  <Link href={`/weldflow/analytics/builder?reportId=${report.id}&addChart=true`}>
                    <Plus className="h-4 w-4 mr-0.5" />
                    {t.projects.analyticsReports.addChart}
                  </Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <PageColumn className="flex flex-1 flex-col py-6">
        {charts.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center p-12">
            <div className="text-center">
              <h3 className="text-base font-semibold">{t.projects.analyticsReports.noCharts}</h3>
              <p className="text-sm text-muted-foreground mt-0.5">{t.projects.analyticsReports.noChartsDescription}</p>
              <Button size="sm" className="h-8 mt-4" asChild>
                <Link href={`/weldflow/analytics/builder?reportId=${report.id}&addChart=true`}>
                  <Plus className="h-4 w-4 mr-0.5" />
                  {t.projects.analyticsReports.addChart}
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <ReportChartGrid boxes={boxes} editing={editing} onChange={setDraft} renderChart={renderCard} />
        )}
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t.projects.analyticsReports.deleteChart}
          description={t.projects.analyticsReports.deleteReportConfirm.replace('{title}', deleting?.title ?? '')}
          confirmLabel={t.projects.analyticsReports.deleteAction}
          cancelLabel={t.projects.analyticsReports.cancel}
          variant="destructive"
          onConfirm={confirmDelete}
        />
        <p role="status" className="sr-only">
          <span key={announcement.count}>{announcement.text}</span>
        </p>
      </PageColumn>
    </div>
  );
}
