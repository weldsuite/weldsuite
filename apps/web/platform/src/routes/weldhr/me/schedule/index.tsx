import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/me/schedule/page';
import '@/lib/breadcrumbs/types';
import { HrMeScheduleSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/me/schedule/')({
  staticData: { breadcrumb: { labelKey: 'schedule' } },
  component: PageComponent,
  pendingComponent: HrMeScheduleSkeleton,
});
