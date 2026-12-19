import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/project/page';
import { PanelProjectSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/projects/$projectId/')({
  component: PageComponent,
  pendingComponent: PanelProjectSkeleton,
});
