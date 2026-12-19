import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/online-store/page';
import { CommerceOnlineStoreSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/online-store/')({
  component: PageComponent,
  pendingComponent: CommerceOnlineStoreSkeleton,
});
