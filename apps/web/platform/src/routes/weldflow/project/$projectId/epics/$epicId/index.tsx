import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/epics/[epicId]/page';
import { FlowProjectEpicSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/epics/$epicId/')({
  component: PageComponent,
  pendingComponent: FlowProjectEpicSkeleton,
});
