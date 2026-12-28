import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/analytics/page';
import { CommerceAnalyticsSkeleton } from '@/app/weldcommerce/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldcommerce/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: CommerceAnalyticsSkeleton,
});
