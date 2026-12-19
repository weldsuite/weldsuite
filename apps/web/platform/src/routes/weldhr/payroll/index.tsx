import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/payroll/page';
import '@/lib/breadcrumbs/types';
import { HrPayrollHomeSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/payroll/')({
  staticData: { breadcrumb: { labelKey: 'payroll' } },
  component: PageComponent,
  pendingComponent: HrPayrollHomeSkeleton,
});
