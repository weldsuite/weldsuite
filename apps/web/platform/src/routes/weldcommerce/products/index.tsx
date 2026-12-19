import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/products/page';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/products/')({
  component: PageComponent,
  pendingComponent: CommerceListSkeleton,
});
