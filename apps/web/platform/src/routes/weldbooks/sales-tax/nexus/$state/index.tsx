import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/nexus/[state]/page';
import { SalesTaxNexusDetailSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/nexus/$state/')({
  component: PageComponent,
  pendingComponent: SalesTaxNexusDetailSkeleton,
});
