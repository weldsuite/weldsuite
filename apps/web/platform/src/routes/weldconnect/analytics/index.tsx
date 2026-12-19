import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/analytics/page';
import { ConnectAnalyticsSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/analytics/')({
  component: PageComponent,
  pendingComponent: ConnectAnalyticsSkeleton,
});
