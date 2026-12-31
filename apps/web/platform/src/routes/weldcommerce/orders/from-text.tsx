import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/orders/from-text/page';
import { CommerceNewOrderSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/orders/from-text')({
  component: PageComponent,
  pendingComponent: CommerceNewOrderSkeleton,
});
