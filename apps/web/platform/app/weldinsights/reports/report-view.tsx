import { useMemo, useState } from 'react';
import { ChevronLeft, MoreHorizontal, Plus } from 'lucide-react';
import { toast } from 'sonner';
import type { InsightChart, InsightReport } from '@weldsuite/app-api-client/schemas/insights';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { ChartArrangeMenu } from '@/app/weldflow/analytics/_components/chart-arrange-menu';
import { CHART_DRAG_HANDLE, ReportChartGrid } from '@/app/weldflow/analytics/_components/report-chart-grid';
import { insertCopy, placeCharts, sameLayout, toStoredLayout, type ChartBox } from '@/app/weldflow/analytics/lib/chart-layout';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useArrangeInsightCharts, useDeleteInsightChart, useDuplicateInsightChart } from '@/hooks/queries/use-insights-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { InsightChartView } from '../components/insight-chart-view';
import { useInsightErrorMessage } from '../hooks/use-insight-error-message';
import { INSIGHTS_PATH, builderPath } from '../lib/paths';

interface ReportViewProps {
  report: InsightReport;
  charts: InsightChart[];
}

/**
 * A saved report: its charts in the grid WeldFlow's reports use, with the same
 * Edit Layout mode. Outside that mode every chart has a menu to edit, copy or
 * delete it.
 */
export function ReportView({ report, charts }: Readonly<ReportViewProps>) {
  const { t } = useI18n();
  const tr = t.projects.analyticsReports;
  useBreadcrumbs([
    { label: t.weldinsights.title, href: INSIGHTS_PATH },
    { label: t.weldinsights.reports.title, href: INSIGHTS_PATH },
    { label: report.title },
  ]);

  const canEdit = useCan('weldinsights:dashboards:update') && report.canEdit;
  const errorMessage = useInsightErrorMessage();
  const arrangeCharts = useArrangeInsightCharts();
  const duplicateChart = useDuplicateInsightChart();
  const deleteChart = useDeleteInsightChart();
  const [deleting, setDeleting] = useState<InsightChart | null>(null);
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
  const announce = (chart: InsightChart, action: string) =>
    setAnnouncement(({ count }) => ({ text: `${chart.title}: ${action}`, count: count + 1 }));
  const showError = (error: unknown) => toast.error(errorMessage(error, tr.reportUpdateFailed));

  const duplicate = async (chart: InsightChart) => {
    try {
      const { data } = await duplicateChart.mutateAsync({ reportId: report.id, chartId: chart.id });
      // From the latest draft: charts can be moved while the copy is made.
      setDraft((latest) => latest && insertCopy(latest, chart.id, data.id));
      announce(chart, tr.duplicateChart);
    } catch (error) {
      showError(error);
    }
  };
  const askDelete = (chart: InsightChart) => {
    setDeleting(chart);
    setConfirmOpen(true);
  };
  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteChart.mutateAsync({ reportId: report.id, chartId: deleting.id });
      announce(deleting, tr.deleteChart);
    } catch (error) {
      showError(error);
    }
    setConfirmOpen(false);
  };
  const saveLayout = async () => {
    try {
      await arrangeCharts.mutateAsync({
        reportId: report.id,
        layouts: boxes.map((box) => ({ chartId: box.id, layout: toStoredLayout(box) })),
      });
      setDraft(null);
    } catch (error) {
      showError(error);
    }
  };

  const chartMenu = (chart: InsightChart) =>
    editing ? (
      <ChartArrangeMenu
        chart={chart}
        boxes={boxes}
        onArrange={(next, action) => {
          setDraft(next);
          announce(chart, action);
        }}
        onDuplicate={() => void duplicate(chart)}
        onDelete={() => askDelete(chart)}
      />
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={fillTemplate(t.weldinsights.reports.chartActions, { title: chart.title })}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={builderPath(report.id, chart.id)}>{t.weldinsights.reports.editChart}</Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void duplicate(chart)}>{tr.duplicateChart}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => askDelete(chart)}>
            {tr.deleteChart}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

  const renderCard = (id: string) => {
    const chart = chartsById.get(id);
    if (!chart) return null;
    return (
      <div className="flex h-full flex-col gap-6 overflow-hidden pb-6">
        <CardHeader className={cn('gap-0 px-0', editing && `${CHART_DRAG_HANDLE} cursor-grab touch-none select-none active:cursor-grabbing`)}>
          <CardTitle className="text-base leading-5">{chart.title}</CardTitle>
          {chart.description && <CardDescription>{chart.description}</CardDescription>}
          {canEdit && <CardAction>{chartMenu(chart)}</CardAction>}
        </CardHeader>
        <CardContent className={cn('min-h-0 flex-1 px-0', editing && 'pointer-events-none')}>
          <InsightChartView chart={chart} animated={animated} className="h-full w-full" />
        </CardContent>
      </div>
    );
  };

  const addChart = (className: string) => (
    <Button size="sm" className={className} asChild>
      <Link href={builderPath(report.id)}>
        <Plus className="h-4 w-4 mr-0.5" />
        {tr.addChart}
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-4 border-b border-border px-3 py-2 md:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="sm" className="h-8 w-8 flex-shrink-0 p-0" asChild>
            <Link href={INSIGHTS_PATH} aria-label={tr.backToReports}>
              <ChevronLeft className="h-4 w-4" />
            </Link>
          </Button>
          <h1 className="truncate text-sm font-medium">{report.title}</h1>
          {(editing || report.description) && (
            <p className="hidden truncate text-sm text-muted-foreground md:block">{editing ? tr.editModeActive : report.description}</p>
          )}
        </div>
        {canEdit && (
          <div className="flex flex-shrink-0 items-center gap-2">
            {editing ? (
              <>
                <Button variant="outline" size="sm" disabled={arrangeCharts.isPending} onClick={() => setDraft(null)}>
                  {tr.cancel}
                </Button>
                <Button size="sm" disabled={!changed || arrangeCharts.isPending} onClick={() => void saveLayout()}>
                  {arrangeCharts.isPending ? tr.savingLayout : tr.saveLayout}
                </Button>
              </>
            ) : (
              <>
                {charts.length > 0 && (
                  <Button variant="outline" size="sm" className="hidden shadow-none md:inline-flex" onClick={startEditing}>
                    {tr.editLayout}
                  </Button>
                )}
                {addChart('h-8')}
              </>
            )}
          </div>
        )}
      </div>

      <PageColumn className="flex flex-1 flex-col py-6">
        {charts.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center p-12">
            <div className="text-center">
              <h3 className="text-base font-semibold">{tr.noCharts}</h3>
              <p className="mt-0.5 text-sm text-muted-foreground">{t.weldinsights.reports.noChartsDescription}</p>
              {canEdit && addChart('mt-4 h-8')}
            </div>
          </div>
        ) : (
          <ReportChartGrid boxes={boxes} editing={editing} onChange={setDraft} renderChart={renderCard} />
        )}
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={tr.deleteChart}
          description={tr.deleteReportConfirm.replace('{title}', deleting?.title ?? '')}
          confirmLabel={tr.deleteAction}
          cancelLabel={tr.cancel}
          variant="destructive"
          onConfirm={confirmDelete}
        />
        <output className="sr-only">
          <span key={announcement.count}>{announcement.text}</span>
        </output>
      </PageColumn>
    </div>
  );
}
