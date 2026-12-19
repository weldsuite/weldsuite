import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/task/[taskId]/page';
import { FlowMyTasksSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/task/$taskId/')({
  component: PageComponent,
  pendingComponent: FlowMyTasksSkeleton,
});
