import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/reports/aged-receivables/page';
import { ReportAgedSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/aged-receivables/')({
  component: PageComponent,
  pendingComponent: ReportAgedSkeleton,
});
