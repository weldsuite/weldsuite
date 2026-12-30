import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { isApiError } from '@weldsuite/api-client';
import { useInsightReport } from '@/hooks/queries/use-insights-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useParams } from '@/lib/router';
import { InsightReportSkeleton } from '../skeletons';
import { ReportView } from './report-view';

/** One report (`/weldinsights/reports/$id`). */
export default function InsightReportPage() {
  const { t } = useI18n();
  const id = useParams().id as string;
  const { data, isPending, error, refetch } = useInsightReport(id);

  if (isPending) return <InsightReportSkeleton />;
  if (data) return <ReportView key={id} report={data.report} charts={data.charts} />;
  if (isApiError(error) && error.status === 404) {
    return <div className="flex items-center justify-center p-8 text-muted-foreground">{t.projects.analyticsReports.reportNotFound}</div>;
  }
  return (
    <div className="p-8">
      <ErrorState message={t.weldinsights.reports.loadError} onRetry={() => void refetch()} />
    </div>
  );
}
