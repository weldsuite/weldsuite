import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/me/time-off/page';
import '@/lib/breadcrumbs/types';
import { HrMeTimeOffSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/me/time-off/')({
  staticData: { breadcrumb: { labelKey: 'timeOff' } },
  component: PageComponent,
  pendingComponent: HrMeTimeOffSkeleton,
});
