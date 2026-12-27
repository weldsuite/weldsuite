import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useAnalyticsReports } from '@/hooks/queries/use-helpdesk-queries';
import { AnalyticsListClient } from './_components/analytics-list-client';
import { DeskCustomReportsSkeleton } from '@/app/welddesk/skeletons';

export default function HelpdeskAnalyticsListPage() {
  const { data, isError, refetch } = useAnalyticsReports();

  if (data) return <AnalyticsListClient reports={data.data ?? []} />;
  if (isError) {
    return (
      <div className="p-6">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }
  return <DeskCustomReportsSkeleton />;
}
