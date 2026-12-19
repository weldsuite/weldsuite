import { AnalyticsListClient } from './_components/analytics-list-client';
import { useProjectAnalyticsReports } from '@/hooks/queries/use-projects-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { FlowAnalyticsListSkeleton } from '@/app/weldflow/skeletons';

export default function ProjectsAnalyticsPage() {
  const { t } = useI18n();
  useBreadcrumbs([
    { label: t.projects.title, href: '/weldflow' },
    { label: t.projects.analytics.title },
  ]);

  const { data, isLoading } = useProjectAnalyticsReports();
  const reports = data?.data || [];

  if (isLoading) return <FlowAnalyticsListSkeleton />;

  return (
    <div className="-mx-3 md:-mx-4 -mt-3 md:-mt-4">
      <AnalyticsListClient reports={reports} stickyOffset={-16} />
    </div>
  );
}
