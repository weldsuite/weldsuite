import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/whiteboard/[whiteboardId]/page';
import { FlowProjectCanvasSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/whiteboard/$whiteboardId/')({
  component: PageComponent,
  pendingComponent: FlowProjectCanvasSkeleton,
});
