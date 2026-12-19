import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/problems/page';
import { DeskProblemsSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/problems/')({
  component: PageComponent,
  pendingComponent: DeskProblemsSkeleton,
});
