import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/certificates/page';
import { SalesTaxCertificatesSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/certificates/')({
  component: PageComponent,
  pendingComponent: SalesTaxCertificatesSkeleton,
});
