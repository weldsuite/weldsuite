import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/files/page';
import { FlowFilesSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/files/')({
  component: PageComponent,
  pendingComponent: FlowFilesSkeleton,
});
