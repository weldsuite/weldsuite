import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/accounts/page';
import { AccountsListSkeleton } from '@/app/weldbooks/accounts/skeletons';

export const Route = createFileRoute('/weldbooks/accounts/')({
  component: PageComponent,
  pendingComponent: AccountsListSkeleton,
});
