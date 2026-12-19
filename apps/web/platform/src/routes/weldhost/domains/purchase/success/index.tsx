import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhost/domains/purchase/success/page';
import { HostPurchaseResultSkeleton } from '@/app/weldhost/skeletons';

export const Route = createFileRoute('/weldhost/domains/purchase/success/')({
  component: PageComponent,
  pendingComponent: HostPurchaseResultSkeleton,
});
