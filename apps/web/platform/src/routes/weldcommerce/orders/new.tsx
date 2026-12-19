import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/orders/new/page';
import { CommerceNewOrderSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/orders/new')({
  component: PageComponent,
  pendingComponent: CommerceNewOrderSkeleton,
});
