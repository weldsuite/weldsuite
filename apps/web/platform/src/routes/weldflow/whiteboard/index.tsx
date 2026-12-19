import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/whiteboard/page';
import { FlowWhiteboardsSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/whiteboard/')({
  component: PageComponent,
  pendingComponent: FlowWhiteboardsSkeleton,
});
