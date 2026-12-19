import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/table/[fileId]/page';
import { FlowProjectSheetSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/table/$fileId/')({
  component: PageComponent,
  pendingComponent: FlowProjectSheetSkeleton,
});
