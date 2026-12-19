import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payroll/page';
import { PayrollListSkeleton } from '@/app/weldbooks/payroll/skeletons';

export const Route = createFileRoute('/weldbooks/payroll/')({
  component: PageComponent,
  pendingComponent: PayrollListSkeleton,
});
