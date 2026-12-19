import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/payroll/import/page';
import { PayrollImportSkeleton } from '@/app/weldbooks/payroll/skeletons';

export const Route = createFileRoute('/weldbooks/payroll/import/')({
  component: PageComponent,
  pendingComponent: PayrollImportSkeleton,
});
