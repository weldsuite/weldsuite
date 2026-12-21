import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/analytics/page';
import { WeldformsAnalyticsSkeleton } from '@/app/weldforms/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldforms/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: WeldformsAnalyticsSkeleton,
});
