import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/fixed-assets/depreciation/page';
import { FixedAssetDepreciationSkeleton } from '@/app/weldbooks/fixed-assets/skeletons';

export const Route = createFileRoute('/weldbooks/fixed-assets/depreciation/')({
  component: PageComponent,
  pendingComponent: FixedAssetDepreciationSkeleton,
});
