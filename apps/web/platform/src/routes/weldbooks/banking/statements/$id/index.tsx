import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/statements/[id]/page';
import { BankStatementWorksheetSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/statements/$id/')({
  component: PageComponent,
  pendingComponent: BankStatementWorksheetSkeleton,
});
