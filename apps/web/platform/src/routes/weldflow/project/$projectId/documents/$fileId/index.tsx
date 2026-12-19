import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/documents/[fileId]/page';
import { FlowProjectDocumentSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/documents/$fileId/')({
  component: PageComponent,
  pendingComponent: FlowProjectDocumentSkeleton,
});
