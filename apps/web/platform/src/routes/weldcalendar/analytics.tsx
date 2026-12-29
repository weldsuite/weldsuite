import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/analytics/page';
import { AnalyticsPageSkeleton } from '@/components/analytics/analytics-page-skeleton';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldcalendar/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: AnalyticsPageSkeleton,
});
