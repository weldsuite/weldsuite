import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/settings/page';
import { FlowProjectSettingsSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/settings/')({
  component: PageComponent,
  pendingComponent: FlowProjectSettingsSkeleton,
});
