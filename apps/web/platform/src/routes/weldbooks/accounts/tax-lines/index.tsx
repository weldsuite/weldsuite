import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/accounts/tax-lines/page';
import { AccountTaxLinesSkeleton } from '@/app/weldbooks/accounts/skeletons';

export const Route = createFileRoute('/weldbooks/accounts/tax-lines/')({
  component: PageComponent,
  pendingComponent: AccountTaxLinesSkeleton,
});
