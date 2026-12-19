import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/categories/page';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/categories/')({
  component: PageComponent,
  pendingComponent: CommerceListSkeleton,
});
