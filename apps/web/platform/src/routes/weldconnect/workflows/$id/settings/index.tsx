import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/workflows/[id]/settings/page';
import { ConnectWorkflowSettingsSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/workflows/$id/settings/')({
  component: PageComponent,
  pendingComponent: ConnectWorkflowSettingsSkeleton,
});
