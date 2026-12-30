import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/purchase-orders/page';

export const Route = createFileRoute('/preview/weldstash/purchase-orders/')({
  staticData: { breadcrumb: { labelKey: 'stashPurchaseOrders' } },
  component: inStashSection(PageComponent, 'buying', 'onItsWay'),
});
