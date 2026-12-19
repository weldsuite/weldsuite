import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/nexus/page';
import { SalesTaxNexusSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/nexus/')({
  component: PageComponent,
  pendingComponent: SalesTaxNexusSkeleton,
});
