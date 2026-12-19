import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/me/tasks/page';
import '@/lib/breadcrumbs/types';
import { HrListSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/me/tasks/')({
  staticData: { breadcrumb: { labelKey: 'tasks' } },
  component: PageComponent,
  pendingComponent: HrListSkeleton,
});
