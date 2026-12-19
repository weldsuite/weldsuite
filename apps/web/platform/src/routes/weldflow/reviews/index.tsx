import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/reviews/page';
import { FlowInboxSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/reviews/')({
  component: PageComponent,
  pendingComponent: FlowInboxSkeleton,
});
