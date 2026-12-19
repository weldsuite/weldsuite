import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/certificate-reports/page';
import { SalesTaxCertificateReportsSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/certificates/reports/')({
  component: PageComponent,
  pendingComponent: SalesTaxCertificateReportsSkeleton,
});
