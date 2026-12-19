import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/scope/value/page';
import { FlowScopeValueSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/scope/value/')({
  component: PageComponent,
  pendingComponent: FlowScopeValueSkeleton,
});
