import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/declarations/page';
import '@/lib/breadcrumbs/types';
import { HrListSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/declarations/')({
  staticData: { breadcrumb: { labelKey: 'declarations' } },
  component: PageComponent,
  pendingComponent: HrListSkeleton,
});
