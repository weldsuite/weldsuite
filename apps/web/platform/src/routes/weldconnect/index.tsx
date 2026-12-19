import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/page';
import { ConnectDashboardSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/')({
  component: PageComponent,
  pendingComponent: ConnectDashboardSkeleton,
});
