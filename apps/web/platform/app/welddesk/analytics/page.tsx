
import { useAnalyticsReports } from '@/hooks/queries/use-helpdesk-queries';
import { AnalyticsListClient } from './_components/analytics-list-client';
import { DeskCustomReportsSkeleton } from '@/app/welddesk/skeletons';

export default function HelpdeskAnalyticsListPage() {
  const { data, isLoading } = useAnalyticsReports();

  if (isLoading) return <DeskCustomReportsSkeleton />;

  return <AnalyticsListClient initialReports={data?.data || []} />;
}
