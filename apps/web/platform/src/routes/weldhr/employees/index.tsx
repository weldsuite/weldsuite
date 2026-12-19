import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/employees/page';
import '@/lib/breadcrumbs/types';
import { HrListSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/employees/')({
  staticData: { breadcrumb: { labelKey: 'employees' } },
  component: PageComponent,
  pendingComponent: HrListSkeleton,
});
