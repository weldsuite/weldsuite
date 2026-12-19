import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/projects/page';
import { FlowProjectsSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/projects/')({
  component: PageComponent,
  pendingComponent: FlowProjectsSkeleton,
});
