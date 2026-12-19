import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/page';
import { FlowMyTasksSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/')({
  component: PageComponent,
  pendingComponent: FlowMyTasksSkeleton,
});
