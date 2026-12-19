import { createFileRoute, Navigate } from '@tanstack/react-router';
import { WeldbooksDashboardSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/')({
  component: () => <Navigate to="/weldbooks/dashboard" />,
  pendingComponent: WeldbooksDashboardSkeleton,
});
