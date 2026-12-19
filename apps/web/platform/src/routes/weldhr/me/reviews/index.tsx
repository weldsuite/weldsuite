import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/me/reviews/page';
import '@/lib/breadcrumbs/types';
import { HrMeReviewsSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/me/reviews/')({
  staticData: { breadcrumb: { labelKey: 'performance' } },
  component: PageComponent,
  pendingComponent: HrMeReviewsSkeleton,
});
