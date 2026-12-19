import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/transactions/page';
import { BankTransactionsSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/transactions/')({
  component: PageComponent,
  pendingComponent: BankTransactionsSkeleton,
});
