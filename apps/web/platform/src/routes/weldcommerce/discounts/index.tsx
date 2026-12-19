import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/discounts/page';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/discounts/')({
  component: PageComponent,
  pendingComponent: CommerceListSkeleton,
});
