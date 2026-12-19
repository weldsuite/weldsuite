import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/orders/page';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/orders/')({
  component: PageComponent,
  pendingComponent: CommerceListSkeleton,
});
