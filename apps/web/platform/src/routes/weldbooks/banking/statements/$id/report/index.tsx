import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/statements/[id]/report/page';
import { BankStatementReportSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/statements/$id/report/')({
  component: PageComponent,
  pendingComponent: BankStatementReportSkeleton,
});
