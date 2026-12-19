import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/appstore/[code]/page';
import { AppStoreDetailSkeleton } from '@/app/appstore/skeletons';

export const Route = createFileRoute('/appstore/$code/')({
  component: PageComponent,
  pendingComponent: AppStoreDetailSkeleton,
});
