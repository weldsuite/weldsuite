import { createFileRoute, Navigate } from '@tanstack/react-router';
import { WeldbooksDashboardSkeleton } from '@/app/weldbooks/skeletons';
import { isBooksAssistantAvailable } from '@/hooks/queries/use-weldbooks-assistant-queries';

export const Route = createFileRoute('/weldbooks/')({
  // Today where the edition has the assistant; the figures elsewhere.
  component: () => <Navigate to={isBooksAssistantAvailable() ? '/weldbooks/today' : '/weldbooks/dashboard'} />,
  pendingComponent: WeldbooksDashboardSkeleton,
});
