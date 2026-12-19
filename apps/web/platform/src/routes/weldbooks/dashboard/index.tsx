import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/dashboard/page';
import { WeldbooksDashboardSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/dashboard/')({
  component: PageComponent,
  pendingComponent: WeldbooksDashboardSkeleton,
});
