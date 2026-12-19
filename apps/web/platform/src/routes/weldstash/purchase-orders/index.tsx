import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/purchase-orders/page';
import { StashPurchaseOrdersSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/purchase-orders/')({
  component: PageComponent,
  pendingComponent: StashPurchaseOrdersSkeleton,
});
