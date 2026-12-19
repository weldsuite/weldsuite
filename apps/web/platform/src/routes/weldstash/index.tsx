import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/page';
import { StashDashboardSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/')({
  component: PageComponent,
  pendingComponent: StashDashboardSkeleton,
});
