import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/fixed-assets/[id]/edit/page';
import { FixedAssetFormSkeleton } from '@/app/weldbooks/fixed-assets/skeletons';

export const Route = createFileRoute('/weldbooks/fixed-assets/$id/edit/')({
  component: PageComponent,
  pendingComponent: FixedAssetFormSkeleton,
});
