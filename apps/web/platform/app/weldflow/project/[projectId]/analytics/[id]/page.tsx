
import { useParams } from '@/lib/router';
import { useQuery } from '@tanstack/react-query';
import { analyticsApi } from '@/app/weldflow/lib/api-client';
import { projectKeys } from '@/hooks/queries/use-projects-queries';
import { ProjectReportViewClient } from './_components/project-report-view-client';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { useI18n } from '@/lib/i18n/provider';
import { FlowProjectReportSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export default function ProjectAnalyticsReportPage() {
  const { t } = useI18n();
  const params = useParams();
  const projectId = params.projectId as string;
  const reportId = params.id as string;

  // Same query keys as the report hooks, so the rename/delete/add-chart mutations invalidate this page.
  const { data: reportResult, isLoading: reportLoading } = useQuery({
    queryKey: projectKeys.analyticsReport(reportId),
    queryFn: () => analyticsApi.getReport(reportId),
    enabled: !!reportId,
  });

  const { data: chartsResult, isLoading: chartsLoading } = useQuery({
    queryKey: projectKeys.analyticsCharts(reportId),
    queryFn: () => analyticsApi.getCharts(reportId),
    enabled: !!reportId,
  });

  if (reportLoading || chartsLoading) return <FlowProjectReportSkeleton />;

  // `GET /project-analytics/reports/:id` answers `{ report, charts }`, not the report itself.
  const report = reportResult?.data?.report;
  const charts = chartsResult?.data ?? reportResult?.data?.charts ?? [];

  if (!report) {
    return (
      <PageColumn className="py-6">
        <p className="text-muted-foreground">{t.projects.analyticsReports.reportNotFound}</p>
      </PageColumn>
    );
  }

  return (
    <PageColumn className="py-6">
      <ProjectReportViewClient
        key={`${report.id}:${charts.map((chart: { id: string }) => chart.id).join(',')}`}
        report={report}
        charts={charts}
        projectId={projectId}
      />
    </PageColumn>
  );
}
