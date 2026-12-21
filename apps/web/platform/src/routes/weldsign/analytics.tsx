import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsign/analytics/page';
import { SignAnalyticsSkeleton } from '@/app/weldsign/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldsign/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: SignAnalyticsSkeleton,
});
