
import { useState, useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { Plus, Edit2, GripVertical, MoreVertical, Trash2, Copy, Unlock, Check, ChevronDown, ChevronsUpDown } from 'lucide-react';
import GridLayout, { Layout } from 'react-grid-layout';
const GridLayoutFixed = GridLayout;
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@weldsuite/ui/components/command';
import { ChartArrangementButtons, useChartArrangement } from '@/components/analytics/chart-arrangement';
import { cn } from '@/lib/utils';
import { paletteColor } from '@weldsuite/ui/lib/chart-palette';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Pie,
  PieChart,
  Radar,
  RadarChart,
  RadialBar,
  RadialBarChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Cell,
  Label as RechartsLabel,
  LabelList,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartTooltip,
  ChartTooltipContent,
} from '@weldsuite/ui/components/chart';
import {
  useCreateAnalyticsChart,
  useCreateAnalyticsReport,
  useDeleteAnalyticsChart,
  useDeleteAnalyticsReport,
  useUpdateAnalyticsChartLayouts,
  useUpdateAnalyticsReport,
  type AnalyticsReport,
  type AnalyticsChart,
} from '@/hooks/queries/use-helpdesk-queries';
import { toast } from 'sonner';
import { reportErrorMessage } from '../../lib/report-errors';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { ChartLayout } from '@/lib/db/schema/helpdesk-analytics-charts';
import { reportDimensionOf, reportLabel } from '../../lib/report-labels';
import type { TranslationsType } from '@/lib/i18n/types';
import { EmptyStateIllustration } from '@/components/entity-list';
import { ReportShareActions } from '../../schedules/report-share-actions';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';

/** One point of a chart, as `/helpdesk-analytics/charts/batch-data` returns it. */
export interface ChartDataPoint {
  label: string;
  value: number;
  fill?: string;
  [key: string]: string | number | undefined;
}

interface ReportViewClientProps {
  report: AnalyticsReport;
  charts: AnalyticsChart[];
  reports: AnalyticsReport[];
}

/** Ref callback for inline-edit inputs: focus once when the input mounts. */
const focusOnMount = (el: HTMLInputElement | null) => el?.focus();

/** A new chart with the settings of `source`; the API takes no nulls, so an empty setting is left out. */
function copyOf(source: AnalyticsChart, title: string) {
  const { reportId, chartType, entity, metric, color, smoothCurve, fillArea, showDataLabels, showLegend, layout } = source;
  return {
    reportId,
    title,
    chartType,
    entity,
    metric,
    color,
    smoothCurve,
    fillArea,
    showDataLabels,
    showLegend,
    layout,
    description: source.description || undefined,
    timeRange: source.timeRange || undefined,
    groupBy: source.groupBy || undefined,
    aggregation: source.aggregation || undefined,
    sortOrder: source.sortOrder || undefined,
    limit: source.limit ?? undefined,
    compareWith: source.compareWith || undefined,
  };
}

const STANDARD_CHART_HEIGHT = 8;

/** Where a chart is on the grid, as it is stored. */
function boxOf({ id, layout }: AnalyticsChart): Layout {
  return {
    i: id,
    x: layout?.x ?? 0,
    y: layout?.y ?? 0,
    w: layout?.w ?? 6,
    h: layout?.h ?? STANDARD_CHART_HEIGHT,
    minW: layout?.minW ?? 4,
    minH: layout?.minH ?? 4,
  };
}

/** One report. Render it with the report's id as `key`: what is being edited belongs to that report. */
export function ReportViewClient({ report, charts, reports }: Readonly<ReportViewClientProps>) {
  const router = useRouter();
  const { getClient } = useAppApiClient();
  const { t } = useI18n();
  const createReport = useCreateAnalyticsReport();
  const updateReport = useUpdateAnalyticsReport();
  const deleteReport = useDeleteAnalyticsReport();
  const createChart = useCreateAnalyticsChart();
  const updateLayouts = useUpdateAnalyticsChartLayouts();
  const deleteChart = useDeleteAnalyticsChart();
  const isSaving = updateReport.isPending || updateLayouts.isPending;

  const showError = (error: unknown, failed: string) => {
    console.error('Failed to change the report:', error);
    toast.error(reportErrorMessage(error, failed, t.helpdesk.analyticsReports.changesNotAllowed));
  };

  const periodOptions = [
    { value: 'today', label: t.helpdesk.analyticsReports.today },
    { value: 'yesterday', label: t.helpdesk.analyticsReports.yesterday },
    { value: 'last_7_days', label: t.helpdesk.analyticsReports.last7Days },
    { value: 'last_30_days', label: t.helpdesk.analyticsReports.last30Days },
    { value: 'last_90_days', label: t.helpdesk.analyticsReports.last90Days },
    { value: 'this_month', label: t.helpdesk.analyticsReports.thisMonth },
    { value: 'this_year', label: t.helpdesk.analyticsReports.yearToDate },
    { value: 'last_year', label: t.helpdesk.analyticsReports.lastYear },
    { value: 'last_365_days', label: t.helpdesk.analyticsReports.last12Months },
    { value: 'all_time', label: t.helpdesk.analyticsReports.allTime },
  ];
  const reportId = report.id;

  const [isEditMode, setIsEditMode] = useState(false);
  const [widgetPeriods, setWidgetPeriods] = useState<Record<string, string>>({});
  const [openPopovers, setOpenPopovers] = useState<Record<string, boolean>>({});
  const [chartData, setChartData] = useState<Record<string, ChartDataPoint[]>>({});
  const [isLoadingData, setIsLoadingData] = useState(true);
  const chartArrangement = useChartArrangement();
  const { layouts, resetLayouts, changeLayouts } = chartArrangement;
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(1500);
  // What the title and description are changed to; the saved ones show outside edit mode.
  const [draft, setDraft] = useState({ title: '', description: '' });
  const { title: pageTitle, description } = isEditMode ? draft : report;
  const pageDescription = description ?? '';
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [reportSelectorOpen, setReportSelectorOpen] = useState(false);
  const [createReportDialogOpen, setCreateReportDialogOpen] = useState(false);
  const [newReportTitle, setNewReportTitle] = useState('');
  const [newReportDescription, setNewReportDescription] = useState('');
  // What the delete confirmation is about: this report, or one of its charts.
  const [confirmDelete, setConfirmDelete] = useState<
    { kind: 'report' } | { kind: 'chart'; chartId: string; title: string } | null
  >(null);

  // Initialize layouts from charts
  useEffect(() => {
    if (charts.length > 0) {
      const chartLayouts = charts.map(boxOf);
      resetLayouts(chartLayouts);
    }
  }, [charts, resetLayouts]);

  // Track container width for responsive grid
  useEffect(() => {
    const updateWidth = () => {
      if (containerRef.current) {
        setContainerWidth(containerRef.current.offsetWidth);
      }
    };

    const timer = setTimeout(updateWidth, 50);
    window.addEventListener('resize', updateWidth);

    const resizeObserver = new ResizeObserver(() => {
      updateWidth();
    });

    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updateWidth);
      resizeObserver.disconnect();
    };
  }, [charts]);

  // Fetch real chart data
  useEffect(() => {
    const fetchChartData = async () => {
      if (charts.length === 0) {
        setIsLoadingData(false);
        return;
      }

      setIsLoadingData(true);
      try {
        const chartsConfig = charts.map((chart) => ({
          chartId: chart.id,
          entity: chart.entity,
          metric: chart.metric,
          timeRange: widgetPeriods[chart.id] || chart.timeRange || 'last_30_days',
          groupBy: chart.groupBy || 'day',
          aggregation: chart.aggregation || 'count',
          sortOrder: chart.sortOrder || 'asc',
          limit: chart.limit || undefined,
        }));

        const client = await getClient();
        const result = await client.post<{ data: Record<string, ChartDataPoint[]> }>('/helpdesk-analytics/charts/batch-data', { charts: chartsConfig });
        setChartData(result.data);
      } catch (error) {
        console.error('Failed to fetch chart data:', error);
      } finally {
        setIsLoadingData(false);
      }
    };

    void fetchChartData();
  }, [charts, widgetPeriods, getClient]);

  // Handle layout changes
  const handleLayoutChange = (newLayout: Layout[]) => {
    if (!isEditMode) return;
    changeLayouts(newLayout);
    setHasUnsavedChanges(true);
  };

  const startEditing = () => {
    setDraft({ title: report.title, description: pageDescription });
    setIsEditMode(true);
  };

  // Save the title, the description and where the charts are. When it fails,
  // everything stays as it is on screen, so it can be tried again.
  const saveLayoutChanges = async () => {
    const chartLayouts = layouts.map((layout) => ({
      chartId: layout.i,
      layout: {
        x: layout.x,
        y: layout.y,
        w: layout.w,
        h: layout.h,
        minW: layout.minW,
        minH: layout.minH,
      } as ChartLayout,
    }));
    try {
      await updateReport.mutateAsync({ reportId, title: pageTitle, description: pageDescription });
      await updateLayouts.mutateAsync({ reportId, layouts: chartLayouts });
      setHasUnsavedChanges(false);
      setIsEditMode(false);
    } catch (error) {
      showError(error, t.helpdesk.analyticsReports.failedToSaveReport);
    }
  };

  // Cancel layout changes
  const cancelLayoutChanges = () => {
    // Reset layouts from charts
    const originalLayouts = charts.map(boxOf);
    resetLayouts(originalLayouts);
    setHasUnsavedChanges(false);
    setIsEditMode(false);
  };

  // Remove a widget
  const removeWidget = async (chartId: string) => {
    try {
      await deleteChart.mutateAsync({ reportId, chartId });
    } catch (error) {
      showError(error, t.helpdesk.analyticsReports.failedToDeleteChart);
    }
  };

  // The API has no route that duplicates a chart, so a duplicate is a new chart
  // with the settings of this one.
  const handleDuplicateChart = async (chartId: string) => {
    const source = charts.find((c) => c.id === chartId);
    if (!source) return;

    try {
      await createChart.mutateAsync(copyOf(source, t.helpdesk.sweep.copyTitle.replace('{title}', source.title)));
    } catch (error) {
      showError(error, t.helpdesk.analyticsReports.failedToAddChart);
    }
  };

  // Open create report dialog
  const openCreateReportDialog = () => {
    setReportSelectorOpen(false);
    setNewReportTitle('');
    setNewReportDescription('');
    setCreateReportDialogOpen(true);
  };

  // Create a new report
  const handleCreateNewReport = async () => {
    const title = newReportTitle.trim();
    if (!title || createReport.isPending) return;

    try {
      const { data } = await createReport.mutateAsync({
        title,
        description: newReportDescription.trim(),
      });
      setCreateReportDialogOpen(false);
      if (data) router.push(`/welddesk/reports/custom/${data.id}`);
    } catch (error) {
      showError(error, t.helpdesk.analyticsReports.failedToCreateReport);
    }
  };

  // Delete current report
  const deleteCurrentReport = async () => {
    try {
      await deleteReport.mutateAsync(reportId);
      const next = reports.find((r) => r.id !== reportId);
      router.push(next ? `/welddesk/reports/custom/${next.id}` : '/welddesk/reports/custom');
    } catch (error) {
      showError(error, t.helpdesk.analyticsReports.failedToDeleteReport);
    }
  };

  const askDeleteReport = () => {
    setReportSelectorOpen(false);
    setConfirmDelete({ kind: 'report' });
  };

  const deleteConfirmDialog = (
    <ConfirmDialog
      open={confirmDelete !== null}
      onOpenChange={(next) => !next && setConfirmDelete(null)}
      title={
        confirmDelete?.kind === 'chart'
          ? t.helpdesk.analyticsReports.deleteChart
          : t.helpdesk.analyticsReports.deleteReportTitle
      }
      description={
        confirmDelete?.kind === 'chart'
          ? t.helpdesk.analyticsReports.deleteChartDescription.replace('{title}', confirmDelete.title)
          : t.helpdesk.analyticsReports.deleteReportDescription.replace('{title}', pageTitle)
      }
      confirmLabel={t.helpdesk.analyticsReports.delete}
      variant="destructive"
      onConfirm={() => {
        const target = confirmDelete;
        setConfirmDelete(null);
        if (target?.kind === 'chart') void removeWidget(target.chartId);
        else if (target?.kind === 'report') void deleteCurrentReport();
      }}
    />
  );

  // Empty state - no charts
  if (charts.length === 0) {
    return (
      <div className="min-h-full bg-background">
        <div className="p-8 space-y-6">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">{pageTitle}</h1>
              <p className="text-muted-foreground mt-1">{pageDescription}</p>
            </div>
            <div className="flex gap-2">
              <ReportShareActions reportId={reportId} />
              <Popover open={reportSelectorOpen} onOpenChange={setReportSelectorOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={reportSelectorOpen}
                    className="w-[200px] justify-between"
                  >
                    {reports.find((r) => r.id === reportId)?.title || t.helpdesk.analyticsReports.selectReport}
                    <ChevronsUpDown className="opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[200px] p-0">
                  <Command>
                    <CommandInput placeholder={t.helpdesk.analyticsReports.searchReport} className="h-9" />
                    <CommandList>
                      <CommandEmpty>{t.helpdesk.analyticsReports.noReportFound}</CommandEmpty>
                      <CommandGroup>
                        {reports.map((r) => (
                          <CommandItem
                            key={r.id}
                            value={r.title}
                            onSelect={() => {
                              router.push(`/welddesk/reports/custom/${r.id}`);
                              setReportSelectorOpen(false);
                            }}
                          >
                            {r.title}
                            <Check
                              className={cn(
                                "ml-auto",
                                reportId === r.id ? "opacity-100" : "opacity-0"
                              )}
                            />
                          </CommandItem>
                        ))}
                      </CommandGroup>
                      <CommandSeparator />
                      <CommandGroup>
                        <CommandItem onSelect={openCreateReportDialog}>
                          <Plus className="mr-0.5 h-4 w-4" />
                          {t.helpdesk.analyticsReports.newReport}
                        </CommandItem>
                        <CommandItem
                          onSelect={askDeleteReport}
                          className="text-red-600 focus:text-red-600"
                        >
                          <Trash2 className="mr-0.5 h-4 w-4 text-red-600 dark:text-red-400" />
                          {t.helpdesk.analyticsReports.delete}
                        </CommandItem>
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              <Button
                variant="outline"
                size="sm"
                className="shadow-none"
                onClick={() => router.push(`/welddesk/reports/custom/builder?reportId=${reportId}`)}
              >
                {t.helpdesk.analyticsReports.addChart}
              </Button>
            </div>
          </div>

          {/* Empty state */}
          <div className="flex flex-col items-center justify-center text-center px-6 min-h-[calc(100dvh-260px)]">
            <EmptyStateIllustration>
              <svg width="120" height="140" viewBox="0 0 120 140" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ transform: 'perspective(600px) rotateY(-6deg) rotateX(4deg)' }}>
                <rect x="16" y="22" width="80" height="100" rx="6" className="fill-white dark:fill-white/[0.03]" />
                <rect x="16" y="22" width="80" height="100" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
                {/* Chart bars */}
                <rect x="32" y="90" width="12" height="20" rx="2" className="fill-gray-200 dark:fill-white/20" />
                <rect x="50" y="75" width="12" height="35" rx="2" className="fill-gray-200 dark:fill-white/20" />
                <rect x="68" y="62" width="12" height="48" rx="2" className="fill-gray-200 dark:fill-white/20" />
                {/* Title lines */}
                <rect x="28" y="32" width="40" height="4" rx="2" className="fill-gray-200 dark:fill-white/15" />
                <rect x="28" y="40" width="28" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/15" opacity="0.5" />
              </svg>
            </EmptyStateIllustration>
            <h3 className="text-[15px] font-semibold text-foreground mb-1.5">{t.helpdesk.analyticsReports.noChartsYet}</h3>
            <p className="text-sm text-muted-foreground mb-5 max-w-[320px] leading-relaxed">{t.helpdesk.analyticsReports.addFirstChart}</p>
            <Button
              size="sm"
              className="bg-black hover:bg-gray-800 text-white"
              onClick={() => router.push(`/welddesk/reports/custom/builder?reportId=${reportId}`)}
            >
              <Plus className="h-4 w-4 mr-0.5" />
              {t.helpdesk.analyticsReports.addChart}
            </Button>
          </div>
        </div>

        {/* Create Report Dialog */}
        <Dialog open={createReportDialogOpen} onOpenChange={setCreateReportDialogOpen}>
          <DialogContent className="sm:max-w-[425px]">
            <DialogHeader>
              <DialogTitle>{t.helpdesk.analyticsReports.createNewReport}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="report-title-empty">{t.helpdesk.analyticsReports.reportTitle}</Label>
                <Input
                  id="report-title-empty"
                  placeholder={t.helpdesk.analyticsReports.reportTitlePlaceholder}
                  value={newReportTitle}
                  onChange={(e) => setNewReportTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateNewReport()}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="report-description-empty">{t.helpdesk.analyticsReports.reportDescription}</Label>
                <Input
                  id="report-description-empty"
                  placeholder={t.helpdesk.analyticsReports.reportDescriptionPlaceholder}
                  value={newReportDescription}
                  onChange={(e) => setNewReportDescription(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateNewReport()}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateReportDialogOpen(false)}>
                {t.helpdesk.analyticsReports.cancel}
              </Button>
              <Button onClick={() => void handleCreateNewReport()} disabled={!newReportTitle.trim() || createReport.isPending}>
                {createReport.isPending ? t.helpdesk.analyticsReports.creating : t.helpdesk.analyticsReports.createReport}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {deleteConfirmDialog}
      </div>
    );
  }

  return (
    <div className="min-h-full bg-background">
      <div className="p-8 space-y-6">
        {/* Grid layout styles */}
        <style>{`
          .react-grid-item > .react-resizable-handle {
            display: ${isEditMode ? 'block' : 'none'};
          }
          .react-grid-item.react-grid-placeholder {
            background: hsl(var(--primary) / 0.1);
            border: 2px dashed hsl(var(--primary) / 0.3);
            border-radius: 8px;
          }
        `}</style>

        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              {isEditMode && isEditingTitle ? (
                <div className="relative inline-block">
                  <span className="text-3xl font-bold tracking-tight invisible whitespace-pre">{pageTitle || t.helpdesk.analyticsReports.pageTitle}</span>
                  <input
                    type="text"
                    value={pageTitle}
                    onChange={(e) => {
                      setDraft({ ...draft, title: e.target.value });
                      setHasUnsavedChanges(true);
                    }}
                    onBlur={() => setIsEditingTitle(false)}
                    onKeyDown={(e) => e.key === 'Enter' && setIsEditingTitle(false)}
                    ref={focusOnMount}
                    className="absolute inset-0 text-2xl font-bold tracking-tight bg-transparent border-b border-primary focus:outline-none"
                    placeholder={t.helpdesk.analyticsReports.pageTitle}
                  />
                </div>
              ) : (
                <>
                  <h1 className="text-2xl font-bold tracking-tight">{pageTitle}</h1>
                  {isEditMode && (
                    <Button
                      variant="ghost"
                      onClick={() => setIsEditingTitle(true)}
                      className="p-1 hover:bg-muted rounded transition-colors"
                    >
                      <Edit2 className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1">
              {isEditMode && isEditingDescription ? (
                <div className="relative inline-block">
                  <span className="text-muted-foreground invisible whitespace-pre">{pageDescription || t.helpdesk.analyticsReports.pageDescription}</span>
                  <input
                    type="text"
                    value={pageDescription}
                    onChange={(e) => {
                      setDraft({ ...draft, description: e.target.value });
                      setHasUnsavedChanges(true);
                    }}
                    onBlur={() => setIsEditingDescription(false)}
                    onKeyDown={(e) => e.key === 'Enter' && setIsEditingDescription(false)}
                    ref={focusOnMount}
                    className="absolute inset-0 text-muted-foreground bg-transparent border-b border-primary focus:outline-none"
                    placeholder={t.helpdesk.analyticsReports.pageDescription}
                  />
                </div>
              ) : (
                <>
                  <p className="text-muted-foreground">{pageDescription}</p>
                  {isEditMode && (
                    <Button
                      variant="ghost"
                      onClick={() => setIsEditingDescription(true)}
                      className="p-1 hover:bg-muted rounded transition-colors"
                    >
                      <Edit2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="flex gap-2">
            {isEditMode ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={cancelLayoutChanges}
                  disabled={isSaving}
                >
                  {t.helpdesk.analyticsReports.cancel}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void saveLayoutChanges()}
                  disabled={!hasUnsavedChanges || !pageTitle.trim() || isSaving}
                >
                  {isSaving ? t.helpdesk.analyticsReports.saving : t.helpdesk.analyticsReports.saveLayout}
                </Button>
              </>
            ) : (
              <>
                <ReportShareActions reportId={reportId} />
                <Popover open={reportSelectorOpen} onOpenChange={setReportSelectorOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={reportSelectorOpen}
                      className="w-[200px] justify-between"
                    >
                      {reports.find((r) => r.id === reportId)?.title || t.helpdesk.analyticsReports.selectReport}
                      <ChevronsUpDown className="opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[200px] p-0">
                    <Command>
                      <CommandInput placeholder={t.helpdesk.analyticsReports.searchReport} className="h-9" />
                      <CommandList>
                        <CommandEmpty>{t.helpdesk.analyticsReports.noReportFound}</CommandEmpty>
                        <CommandGroup>
                          {reports.map((r) => (
                            <CommandItem
                              key={r.id}
                              value={r.title}
                              onSelect={() => {
                                router.push(`/welddesk/reports/custom/${r.id}`);
                                setReportSelectorOpen(false);
                              }}
                            >
                              {r.title}
                              <Check
                                className={cn(
                                  "ml-auto",
                                  reportId === r.id ? "opacity-100" : "opacity-0"
                                )}
                              />
                            </CommandItem>
                          ))}
                        </CommandGroup>
                        <CommandSeparator />
                        <CommandGroup>
                          <CommandItem onSelect={openCreateReportDialog}>
                            <Plus className="mr-0.5 h-4 w-4" />
                            {t.helpdesk.analyticsReports.newReport}
                          </CommandItem>
                          <CommandItem
                            onSelect={askDeleteReport}
                            className="text-red-600 focus:text-red-600"
                          >
                            <Trash2 className="mr-0.5 h-4 w-4 text-red-600 dark:text-red-400" />
                            {t.helpdesk.analyticsReports.delete}
                          </CommandItem>
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <Button
                  variant="outline"
                  size="sm"
                  className="shadow-none"
                  onClick={startEditing}
                >
                  {t.helpdesk.analyticsReports.edit}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="shadow-none"
                  onClick={() => router.push(`/welddesk/reports/custom/builder?reportId=${reportId}`)}
                >
                  {t.helpdesk.analyticsReports.addChart}
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Edit mode indicator */}
        {isEditMode && (
          <div className="bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded-lg px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Unlock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <span className="text-sm font-medium text-blue-700 dark:text-blue-300">
                {t.helpdesk.analyticsReports.editModeActive}
              </span>
            </div>
            <ChartArrangementButtons
              chartArrangement={chartArrangement}
              customLabel={t.helpdesk.analyticsReports.custom}
              onChange={() => setHasUnsavedChanges(true)}
            />
          </div>
        )}

        {/* Charts Grid */}
        <div ref={containerRef} className="w-full">
          <GridLayoutFixed
            className="layout"
            layout={layouts}
            cols={12}
            rowHeight={54}
            width={containerWidth}
            onLayoutChange={handleLayoutChange}
            draggableHandle=".drag-handle"
            onDragStart={() => setIsDragging(true)}
            onDragStop={() => setIsDragging(false)}
            isDraggable={isEditMode}
            isResizable={isEditMode}
            resizeHandles={['se', 'sw', 'ne', 'nw']}
            margin={[16, 16]}
            containerPadding={[0, 0]}
          >
            {charts.map((chart) => {
              const dynamicChartConfig = {
                value: {
                  label: chart.title || t.helpdesk.analyticsReports.chartTitle,
                  color: chart.color || "#3b82f6",
                },
              } satisfies ChartConfig;

              const points = displayPoints(chartData[chart.id], chart.metric, t.helpdesk.reports);
              let chartBody: ReactNode;
              if (isLoadingData && !points) {
                chartBody = (
                  <div className="h-full w-full flex items-center justify-center">
                    <div className="text-sm text-muted-foreground">{t.helpdesk.analyticsReports.loadingData}</div>
                  </div>
                );
              } else if (!points || points.length === 0) {
                chartBody = (
                  <div className="h-full w-full flex flex-col items-center justify-center">
                    <p className="text-sm text-muted-foreground">{t.helpdesk.analyticsReports.noDataAvailable}</p>
                  </div>
                );
              } else {
                chartBody = (
                  <ChartContainer config={dynamicChartConfig} className="h-full w-full">
                    {renderChart(chart, points, t.helpdesk.analyticsReports.total)}
                  </ChartContainer>
                );
              }

              return (
                <div key={chart.id} className="h-full w-full">
                  <Card className={`relative w-full h-full flex flex-col overflow-hidden border-gray-200/50 dark:border-border/50 shadow-none ${isDragging ? 'opacity-80' : ''}`}>
                    {/* Edit mode controls */}
                    {isEditMode && (
                      <div className="absolute top-4 right-4 z-10 flex items-center gap-1">
                        <Button variant="ghost" className="drag-handle p-1 rounded hover:bg-gray-100 dark:hover:bg-secondary cursor-move">
                          <GripVertical className="h-4 w-4 text-gray-600 dark:text-muted-foreground" />
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" className="p-1 rounded hover:bg-gray-100 dark:hover:bg-secondary">
                              <MoreVertical className="h-4 w-4 text-gray-600 dark:text-muted-foreground" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem
                              onClick={() => void handleDuplicateChart(chart.id)}
                              className="flex items-center gap-2 text-sm"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              {t.helpdesk.analyticsReports.duplicateChart}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() =>
                                setConfirmDelete({
                                  kind: 'chart',
                                  chartId: chart.id,
                                  title: chart.title || t.helpdesk.analyticsReports.chartTitle,
                                })
                              }
                              className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400 focus:text-red-600 dark:focus:text-red-400 focus:bg-red-50 dark:focus:bg-red-950/50"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                              {t.helpdesk.analyticsReports.deleteChart}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )}

                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <CardTitle className="text-base">{chart.title}</CardTitle>
                          <CardDescription className="text-sm">{chart.description}</CardDescription>
                        </div>
                        {!isEditMode && (
                          <Popover
                            open={openPopovers[chart.id] || false}
                            onOpenChange={(open) => setOpenPopovers((prev) => ({ ...prev, [chart.id]: open }))}
                          >
                            <PopoverTrigger asChild>
                              <Button
                                variant="outline"
                                role="combobox"
                                aria-expanded={openPopovers[chart.id] || false}
                                className="w-[140px] h-9 justify-between"
                              >
                                {periodOptions.find((option) => option.value === (widgetPeriods[chart.id] || chart.timeRange || 'last_30_days'))?.label}
                                <ChevronDown className="opacity-50" />
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-[140px] p-0">
                              <Command>
                                <CommandList>
                                  <CommandEmpty>{t.helpdesk.analyticsReports.noPeriodFound}</CommandEmpty>
                                  <CommandGroup>
                                    {periodOptions.map((option) => (
                                      <CommandItem
                                        key={option.value}
                                        value={option.value}
                                        onSelect={(currentValue) => {
                                          setWidgetPeriods((prev) => ({ ...prev, [chart.id]: currentValue }));
                                          setOpenPopovers((prev) => ({ ...prev, [chart.id]: false }));
                                        }}
                                      >
                                        {option.label}
                                        <Check
                                          className={cn(
                                            "ml-auto",
                                            (widgetPeriods[chart.id] || chart.timeRange || 'last_30_days') === option.value ? "opacity-100" : "opacity-0"
                                          )}
                                        />
                                      </CommandItem>
                                    ))}
                                  </CommandGroup>
                                </CommandList>
                              </Command>
                            </PopoverContent>
                          </Popover>
                        )}
                      </div>
                    </CardHeader>
                    {/* min-h-0, not a fixed minimum: a new chart is 4 grid rows high, and a
                        200px floor pushed its x-axis out below the card's border. */}
                    <CardContent className="pb-2 pt-0 flex-1 min-h-0 overflow-hidden">
                      {chartBody}
                    </CardContent>
                  </Card>
                </div>
              );
            })}
          </GridLayoutFixed>
        </div>
      </div>

      {/* Create Report Dialog */}
      <Dialog open={createReportDialogOpen} onOpenChange={setCreateReportDialogOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{t.helpdesk.analyticsReports.createNewReport}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="report-title">{t.helpdesk.analyticsReports.reportTitle}</Label>
              <Input
                id="report-title"
                placeholder={t.helpdesk.analyticsReports.reportTitlePlaceholder}
                value={newReportTitle}
                onChange={(e) => setNewReportTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleCreateNewReport()}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="report-description">{t.helpdesk.analyticsReports.reportDescription}</Label>
              <Input
                id="report-description"
                placeholder={t.helpdesk.analyticsReports.reportDescriptionPlaceholder}
                value={newReportDescription}
                onChange={(e) => setNewReportDescription(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleCreateNewReport()}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateReportDialogOpen(false)}>
              {t.helpdesk.analyticsReports.cancel}
            </Button>
            <Button onClick={() => void handleCreateNewReport()} disabled={!newReportTitle.trim() || createReport.isPending}>
              {createReport.isPending ? t.helpdesk.analyticsReports.creating : t.helpdesk.analyticsReports.createReport}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {deleteConfirmDialog}
    </div>
  );
}

// Helper function to render charts based on type
// Data format: { label: string, value: number, fill?: string, name?: string }
export function renderChart(chart: AnalyticsChart, data: ChartDataPoint[], totalLabel: string = 'Total') {
  const hasData = data && data.length > 0;
  const points: ChartDataPoint[] = hasData ? data : [];

  switch (chart.chartType) {
    case 'area-chart':
    case undefined:
      return renderAreaChart(chart, points);
    case 'area-linear':
      return renderAreaLinearChart(chart, points);
    case 'area-stacked':
      // For stacked charts with real data, use single value for now
      return renderAreaStackedChart(chart, points);
    case 'bar-multiple':
      // For bar charts with real data, use single value
      return renderBarMultipleChart(chart, points);
    case 'bar-mixed':
      return renderBarMixedChart(points);
    case 'bar-stacked':
      // For stacked bar charts with real data, use single value
      return renderBarStackedChart(chart, points);
    case 'bar-negative':
      return renderBarNegativeChart(points);
    case 'pie-label':
      return renderPieLabelChart(points);
    case 'pie-donut':
      return renderPieDonutChart(points, totalLabel);
    case 'radar-lines':
      return renderRadarLinesChart(chart, points);
    case 'radial-simple':
      return renderRadialSimpleChart(points);
    case 'radial-text':
      return renderRadialTextChart(points, totalLabel);
    default:
      return renderDefaultChart(chart, points);
  }
}

const TOOLTIP_WRAPPER_STYLE = { zIndex: 1000, outline: 'none' } as const;

function formatTick(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value);
  return text.length > 14 ? `${text.slice(0, 13)}…` : text;
}

/** A series bucket ("2026-03-09", "2026-03-09T14:00", "2026-03") as a short local date. */
function dateLabel(label: string): string {
  const utc = { timeZone: 'UTC' } as const;
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
    return new Date(`${label}T00:00:00Z`).toLocaleDateString(getIntlLocale(getLocale()), { month: 'short', day: 'numeric', ...utc });
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(label)) {
    return new Date(`${label}:00Z`).toLocaleString(getIntlLocale(getLocale()), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...utc });
  }
  if (/^\d{4}-\d{2}$/.test(label)) {
    return new Date(`${label}-01T00:00:00Z`).toLocaleDateString(getIntlLocale(getLocale()), { month: 'short', year: '2-digit', ...utc });
  }
  return label;
}

/** desk-api's points with readable labels: translated keys for a breakdown, local dates for a series. */
export function displayPoints(
  points: ChartDataPoint[] | undefined,
  metric: string,
  t: TranslationsType['helpdesk']['reports'],
): ChartDataPoint[] | undefined {
  if (!points) return points;
  const dimension = reportDimensionOf(metric);
  return points.map((point) => ({
    ...point,
    label: dimension ? reportLabel(dimension, point.label, t) : dateLabel(point.label),
  }));
}

type LabelViewBox = ComponentProps<typeof RechartsLabel>['viewBox'];

// Centered value + caption inside polar charts; renders nothing without a polar view box
function renderCenterLabel(viewBox: LabelViewBox, value: number, valueClassName: string, totalLabel: string) {
  if (!viewBox || !("cx" in viewBox) || !("cy" in viewBox)) return null;

  return (
    <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
      <tspan x={viewBox.cx} y={viewBox.cy} className={valueClassName}>{value.toLocaleString(getIntlLocale(getLocale()))}</tspan>
      <tspan x={viewBox.cx} y={(viewBox.cy || 0) + 24} className="fill-muted-foreground">{totalLabel}</tspan>
    </text>
  );
}

/** Room above the highest point and the top value. */
const VALUE_CHART_MARGIN = { left: 0, right: 12, top: 20, bottom: 0 } as const;
/** With more bars than this their values would run into each other; the scale says enough. */
const MAX_BAR_VALUES = 12;

function formatValue(value: unknown): string {
  return typeof value === 'number'
    ? value.toLocaleString(getIntlLocale(getLocale()), { maximumFractionDigits: 1, notation: Math.abs(value) >= 100_000 ? 'compact' : 'standard' })
    : String(value ?? '');
}

/** The scale on the left. A function, not a component: Recharts only knows its own elements. */
function valueAxis() {
  return <YAxis tickLine={false} axisLine={false} tickMargin={4} width={44} tickFormatter={formatValue} />;
}

function barValues(points: ChartDataPoint[]) {
  if (points.length > MAX_BAR_VALUES) return null;
  return <LabelList dataKey="value" position="top" className="fill-foreground" fontSize={12} formatter={formatValue} />;
}

const sliceColor = (point: ChartDataPoint, index: number) => point.fill ?? paletteColor(index);

/** Each part its own colour. */
function sliceCells(points: ChartDataPoint[]) {
  return points.map((point, index) => <Cell key={`${point.label}-${index}`} fill={sliceColor(point, index)} />);
}

/** What each colour stands for, with its value. */
function SliceLegend({ points }: Readonly<{ points: ChartDataPoint[] }>) {
  return (
    <ul className="flex max-h-24 flex-wrap items-center justify-center gap-x-4 gap-y-1 overflow-y-auto pt-3 text-xs">
      {points.map((point, index) => (
        <li key={`${point.label}-${index}`} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: sliceColor(point, index) }} />
          <span className="text-muted-foreground">{point.label}</span>
          <span className="font-medium tabular-nums">{formatValue(point.value)}</span>
        </li>
      ))}
    </ul>
  );
}

function sliceLegend(points: ChartDataPoint[]) {
  return <ChartLegend content={<SliceLegend points={points} />} />;
}

function renderAreaChart(chart: AnalyticsChart, points: ChartDataPoint[]) {
  return (
    <AreaChart accessibilityLayer data={points} margin={VALUE_CHART_MARGIN}>
      <CartesianGrid vertical={false} />
      {valueAxis()}
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={formatTick} />
      <ChartTooltip cursor={{ stroke: "hsl(var(--border))", strokeWidth: 1 }} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent labelFormatter={String} />} />
      <Area dataKey="value" type={chart.smoothCurve ? "monotone" : "linear"} fill={chart.fillArea ? chart.color : "transparent"} fillOpacity={chart.fillArea ? 0.2 : 0} stroke={chart.color} strokeWidth={2} dot={chart.showDataLabels} />
    </AreaChart>
  );
}

function renderAreaLinearChart(chart: AnalyticsChart, points: ChartDataPoint[]) {
  return (
    <AreaChart accessibilityLayer data={points} margin={VALUE_CHART_MARGIN}>
      <CartesianGrid vertical={false} />
      {valueAxis()}
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={formatTick} />
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent indicator="dot" labelKey="label" />} />
      <Area dataKey="value" type="linear" fill={chart.color} fillOpacity={0.4} stroke={chart.color} />
    </AreaChart>
  );
}

function renderAreaStackedChart(chart: AnalyticsChart, points: ChartDataPoint[]) {
  return (
    <AreaChart accessibilityLayer data={points} margin={VALUE_CHART_MARGIN}>
      <CartesianGrid vertical={false} />
      {valueAxis()}
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={formatTick} />
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent indicator="dot" labelKey="label" />} />
      <Area dataKey="value" type="monotone" fill={chart.color} fillOpacity={0.4} stroke={chart.color} />
    </AreaChart>
  );
}

function renderBarMultipleChart(chart: AnalyticsChart, points: ChartDataPoint[]) {
  return (
    <BarChart accessibilityLayer data={points} margin={VALUE_CHART_MARGIN}>
      <CartesianGrid vertical={false} />
      {valueAxis()}
      <XAxis dataKey="label" tickLine={false} tickMargin={10} axisLine={false} tickFormatter={formatTick} />
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent indicator="dashed" />} />
      <Bar dataKey="value" fill={chart.color} radius={4} maxBarSize={64}>
        {barValues(points)}
      </Bar>
    </BarChart>
  );
}

function renderBarMixedChart(points: ChartDataPoint[]) {
  return (
    <BarChart accessibilityLayer data={points} layout="vertical" margin={{ left: 0, right: 40 }}>
      <YAxis dataKey="label" type="category" tickLine={false} tickMargin={10} axisLine={false} width={80} />
      <XAxis dataKey="value" type="number" hide />
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent hideLabel />} />
      {/* `layout` lives on BarChart (recharts v3 removed it from Bar); already set above. */}
      <Bar dataKey="value" radius={5} maxBarSize={40}>
        {sliceCells(points)}
        <LabelList dataKey="value" position="right" className="fill-foreground" fontSize={12} formatter={formatValue} />
      </Bar>
    </BarChart>
  );
}

function renderBarStackedChart(chart: AnalyticsChart, points: ChartDataPoint[]) {
  return (
    <BarChart accessibilityLayer data={points} margin={VALUE_CHART_MARGIN}>
      <CartesianGrid vertical={false} />
      {valueAxis()}
      <XAxis dataKey="label" tickLine={false} tickMargin={10} axisLine={false} tickFormatter={formatTick} />
      <ChartTooltip wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent hideLabel />} />
      <Bar dataKey="value" fill={chart.color} radius={4} maxBarSize={64}>
        {barValues(points)}
      </Bar>
    </BarChart>
  );
}

function renderBarNegativeChart(points: ChartDataPoint[]) {
  return (
    <BarChart accessibilityLayer data={points} margin={VALUE_CHART_MARGIN}>
      <CartesianGrid vertical={false} />
      {valueAxis()}
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent hideLabel hideIndicator />} />
      <Bar dataKey="value">
        <LabelList position="top" dataKey="label" fillOpacity={1} />
        {points.map((item: ChartDataPoint, index: number) => (
          <Cell key={item.label || index} fill={item.value > 0 ? "var(--chart-1)" : "var(--chart-2)"} />
        ))}
      </Bar>
    </BarChart>
  );
}

function renderPieLabelChart(points: ChartDataPoint[]) {
  return (
    <PieChart>
      <ChartTooltip wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent nameKey="label" hideLabel />} />
      <Pie data={points} dataKey="value" nameKey="label" strokeWidth={2}>
        {sliceCells(points)}
      </Pie>
      {sliceLegend(points)}
    </PieChart>
  );
}

function renderPieDonutChart(points: ChartDataPoint[], totalLabel: string) {
  const total = points.reduce((acc: number, curr: ChartDataPoint) => acc + (curr.value || 0), 0);

  return (
    <PieChart>
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent nameKey="label" hideLabel />} />
      <Pie data={points} dataKey="value" nameKey="label" innerRadius="60%" outerRadius="90%" strokeWidth={2}>
        {sliceCells(points)}
        <RechartsLabel
          content={({ viewBox }) => renderCenterLabel(viewBox, total, "fill-foreground text-2xl font-bold", totalLabel)}
        />
      </Pie>
      {sliceLegend(points)}
    </PieChart>
  );
}

function renderRadarLinesChart(chart: AnalyticsChart, points: ChartDataPoint[]) {
  return (
    <RadarChart data={points}>
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent indicator="line" />} />
      <PolarAngleAxis dataKey="label" />
      <PolarGrid radialLines={false} />
      <Radar dataKey="value" fill={chart.color} fillOpacity={0} stroke={chart.color} strokeWidth={2} />
    </RadarChart>
  );
}

function renderRadialSimpleChart(points: ChartDataPoint[]) {
  return (
    <RadialBarChart data={points} innerRadius="20%" outerRadius="100%">
      <ChartTooltip cursor={false} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent hideLabel nameKey="label" />} />
      <RadialBar dataKey="value" background>
        {sliceCells(points)}
      </RadialBar>
      {sliceLegend(points)}
    </RadialBarChart>
  );
}

function renderRadialTextChart(points: ChartDataPoint[], totalLabel: string) {
  const value = points[0]?.value || 0;

  return (
    <RadialBarChart data={points.slice(0, 1)} startAngle={0} endAngle={250} innerRadius={80} outerRadius={110}>
      <PolarGrid gridType="circle" radialLines={false} stroke="none" className="first:fill-muted last:fill-background" polarRadius={[86, 74]} />
      <RadialBar dataKey="value" background cornerRadius={10} />
      <PolarRadiusAxis tick={false} tickLine={false} axisLine={false}>
        <RechartsLabel
          content={({ viewBox }) => renderCenterLabel(viewBox, value, "fill-foreground text-4xl font-bold", totalLabel)}
        />
      </PolarRadiusAxis>
    </RadialBarChart>
  );
}

function renderDefaultChart(chart: AnalyticsChart, points: ChartDataPoint[]) {
  return (
    <AreaChart accessibilityLayer data={points} margin={VALUE_CHART_MARGIN}>
      <CartesianGrid vertical={false} />
      {valueAxis()}
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={formatTick} />
      <ChartTooltip cursor={{ stroke: "hsl(var(--border))", strokeWidth: 1 }} wrapperStyle={TOOLTIP_WRAPPER_STYLE} content={<ChartTooltipContent labelFormatter={String} />} />
      <Area dataKey="value" type="monotone" fill={chart.color} fillOpacity={0.2} stroke={chart.color} strokeWidth={2} />
    </AreaChart>
  );
}
