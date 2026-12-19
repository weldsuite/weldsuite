import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/agents/page';
import { AgentsOverviewSkeleton } from '@/app/agents/skeletons';

export const Route = createFileRoute('/agents/')({
  component: PageComponent,
  pendingComponent: AgentsOverviewSkeleton,
});
