import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/page';
import { CommerceOverviewSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/')({
  component: PageComponent,
  pendingComponent: CommerceOverviewSkeleton,
});
