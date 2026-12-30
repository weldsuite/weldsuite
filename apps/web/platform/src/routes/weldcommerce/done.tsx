import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/done/page';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/done')({
  component: PageComponent,
  pendingComponent: CommerceListSkeleton,
});
