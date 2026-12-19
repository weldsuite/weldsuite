import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/purchase-orders/[orderId]/page';
import { StashPurchaseOrderSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/purchase-orders/$orderId/')({
  component: PageComponent,
  pendingComponent: StashPurchaseOrderSkeleton,
});
