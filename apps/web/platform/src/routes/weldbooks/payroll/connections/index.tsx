import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payroll/connections/page';
import { PayrollConnectionsSkeleton } from '@/app/weldbooks/payroll/skeletons';

export const Route = createFileRoute('/weldbooks/payroll/connections/')({
  component: PageComponent,
  pendingComponent: PayrollConnectionsSkeleton,
});
