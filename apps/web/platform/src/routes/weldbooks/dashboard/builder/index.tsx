import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/dashboard/builder/page';
import { WeldbooksDashboardBuilderSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/dashboard/builder/')({
  component: PageComponent,
  pendingComponent: WeldbooksDashboardBuilderSkeleton,
});
