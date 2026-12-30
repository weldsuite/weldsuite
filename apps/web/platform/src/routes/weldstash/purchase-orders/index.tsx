import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/purchase-orders/page';
import { StashPurchaseOrdersSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/purchase-orders/')({
  staticData: { breadcrumb: { labelKey: 'stashPurchaseOrders' } },
  component: inStashSection(PageComponent, 'buying', 'onItsWay'),
  pendingComponent: StashPurchaseOrdersSkeleton,
});
