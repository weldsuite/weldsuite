import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/page';
import { BankAccountsSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/')({
  component: PageComponent,
  pendingComponent: BankAccountsSkeleton,
});
