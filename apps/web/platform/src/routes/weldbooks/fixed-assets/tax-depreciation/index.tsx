import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/fixed-assets/tax-depreciation/page';
import { FixedAssetTaxDepreciationSkeleton } from '@/app/weldbooks/fixed-assets/skeletons';

export const Route = createFileRoute('/weldbooks/fixed-assets/tax-depreciation/')({
  component: PageComponent,
  pendingComponent: FixedAssetTaxDepreciationSkeleton,
});
