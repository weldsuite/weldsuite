import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/reports/aged-payables/page';
import { ReportAgedSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/aged-payables/')({
  component: PageComponent,
  pendingComponent: ReportAgedSkeleton,
});
