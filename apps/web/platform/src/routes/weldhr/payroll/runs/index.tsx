import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/payroll/runs/page';
import '@/lib/breadcrumbs/types';
import { HrListSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/payroll/runs/')({
  staticData: { breadcrumb: { labelKey: 'payRuns' } },
  component: PageComponent,
  pendingComponent: HrListSkeleton,
});
