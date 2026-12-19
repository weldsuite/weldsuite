import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/page';
import '@/lib/breadcrumbs/types';
import { CrmTasksSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/')({
  staticData: { breadcrumb: { labelKey: 'myTasks' } },
  component: PageComponent,
  pendingComponent: CrmTasksSkeleton,
});
