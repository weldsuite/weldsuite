import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/analytics/page';
import { AnalyticsPageSkeleton } from '@/components/analytics/analytics-page-skeleton';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldchat/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: AnalyticsPageSkeleton,
});
