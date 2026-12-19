import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/accounts/[id]/edit/page';
import { AccountFormSkeleton } from '@/app/weldbooks/accounts/skeletons';

export const Route = createFileRoute('/weldbooks/accounts/$id/edit/')({
  component: PageComponent,
  pendingComponent: AccountFormSkeleton,
});
