import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/payroll/employees/page';
import '@/lib/breadcrumbs/types';
import { HrListSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/payroll/employees/')({
  staticData: { breadcrumb: { labelKey: 'payrollEmployees' } },
  component: PageComponent,
  pendingComponent: HrListSkeleton,
});
