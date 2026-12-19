import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/intake/page';
import { FlowInboxSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/intake/')({
  component: PageComponent,
  pendingComponent: FlowInboxSkeleton,
});
