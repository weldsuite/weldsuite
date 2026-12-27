import { useParams } from '@/lib/router';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useAnalyticsReport, useAnalyticsCharts, useAnalyticsReports } from '@/hooks/queries/use-helpdesk-queries';
import { useRedirectWhenMissing } from '@/hooks/use-redirect-when-missing';
import { useI18n } from '@/lib/i18n/provider';
import { DeskCustomReportSkeleton } from '@/app/welddesk/skeletons';
import { ReportViewClient } from './_components/report-view-client';

export default function HelpdeskAnalyticsReportPage() {
  const { t } = useI18n();
  const params = useParams();
  const reportId = params.id as string;

  const reportQuery = useAnalyticsReport(reportId);
  const chartsQuery = useAnalyticsCharts(reportId);
  const { data: reports } = useAnalyticsReports();
  const report = reportQuery.data?.data;
  const charts = chartsQuery.data?.data;

  // Back to the list only once the report is known to be gone: on a reload
  // nothing is loaded yet, and a failed request says nothing about the report.
  const status = useRedirectWhenMissing(reportQuery, !!report, '/welddesk/reports/custom');

  if (report && charts) {
    return <ReportViewClient key={report.id} report={report} charts={charts} reports={reports?.data ?? []} />;
  }
  if (status === 'error' || (report && chartsQuery.isError)) {
    return (
      <div className="p-6">
        <ErrorState
          message={t.helpdesk.analyticsReports.failedToLoadReport}
          onRetry={() => {
            if (reportQuery.isError) void reportQuery.refetch();
            if (chartsQuery.isError) void chartsQuery.refetch();
          }}
        />
      </div>
    );
  }
  return <DeskCustomReportSkeleton />;
}
