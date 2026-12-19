import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/statements/page';
import { BankStatementsSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/statements/')({
  component: PageComponent,
  pendingComponent: BankStatementsSkeleton,
});
