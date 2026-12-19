
import { useParams } from '@/lib/router';
import { ReportViewClient } from './_components/report-view-client';
import { useProjectAnalyticsReport, useProjectAnalyticsCharts } from '@/hooks/queries/use-projects-queries';
import { useI18n } from '@/lib/i18n/provider';
import { FlowAnalyticsReportSkeleton } from '@/app/weldflow/skeletons';

export default function ProjectsAnalyticsReportPage() {
  const { t } = useI18n();
  const params = useParams();
  const id = params.id as string;

  const { data: reportResult, isLoading: reportLoading } = useProjectAnalyticsReport(id);
  const { data: chartsResult, isLoading: chartsLoading } = useProjectAnalyticsCharts(id);

  const isLoading = reportLoading || chartsLoading;

  if (isLoading) return <FlowAnalyticsReportSkeleton />;

  const report = reportResult?.data?.report;
  const charts = chartsResult?.data || reportResult?.data?.charts || [];

  if (!report) {
    return <div className="flex items-center justify-center p-8 text-muted-foreground">{t.projects.analyticsReports.reportNotFound}</div>;
  }

  return (
    <ReportViewClient report={report} charts={charts} />
  );
}
