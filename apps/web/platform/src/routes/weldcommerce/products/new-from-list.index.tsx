import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/products/new-from-list/page';
import { CommerceNewOrderSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/products/new-from-list/')({
  component: PageComponent,
  pendingComponent: CommerceNewOrderSkeleton,
});
