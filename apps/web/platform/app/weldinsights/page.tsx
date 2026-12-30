import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useInsightReports } from '@/hooks/queries/use-insights-queries';
import { useI18n } from '@/lib/i18n/provider';
import { ReportsList } from './components/reports-list';
import { INSIGHTS_PATH } from './lib/paths';
import { InsightReportsSkeleton } from './skeletons';

/** The saved reports of the workspace, WeldInsights' first page (`/weldinsights`). */
export default function InsightReportsPage() {
  const { t } = useI18n();
  useBreadcrumbs([{ label: t.weldinsights.title, href: INSIGHTS_PATH }, { label: t.weldinsights.reports.title }]);
  const { data, isPending, refetch } = useInsightReports();

  if (isPending) return <InsightReportsSkeleton />;
  if (!data) {
    return (
      <div className="p-8">
        <ErrorState message={t.weldinsights.reports.loadError} onRetry={() => void refetch()} />
      </div>
    );
  }
  return <ReportsList reports={data} />;
}
