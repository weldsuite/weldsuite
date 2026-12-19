import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/accounts/add/page';
import { AccountFormSkeleton } from '@/app/weldbooks/accounts/skeletons';

export const Route = createFileRoute('/weldbooks/accounts/add/')({
  component: PageComponent,
  pendingComponent: AccountFormSkeleton,
});
