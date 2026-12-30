import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/analytics/figures-page';
import { CommerceAnalyticsSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/figures')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: CommerceAnalyticsSkeleton,
});
