import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/problems/[problemId]/page';
import { DeskProblemSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/problems/$problemId')({
  component: PageComponent,
  pendingComponent: DeskProblemSkeleton,
});
