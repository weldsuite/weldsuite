import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/intake/roadmap/page';
import { FlowRoadmapSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/intake/roadmap/')({
  component: PageComponent,
  pendingComponent: FlowRoadmapSkeleton,
});
