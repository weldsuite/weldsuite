import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/annual-reports/[id]/page';
import { WeldbooksAnnualReportSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/annual-reports/$id/')({
  component: PageComponent,
  pendingComponent: WeldbooksAnnualReportSkeleton,
});
