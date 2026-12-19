import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/fixed-assets/page';
import { FixedAssetsListSkeleton } from '@/app/weldbooks/fixed-assets/skeletons';

export const Route = createFileRoute('/weldbooks/fixed-assets/')({
  component: PageComponent,
  pendingComponent: FixedAssetsListSkeleton,
});
