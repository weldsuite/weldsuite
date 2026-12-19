import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/saved-replies/page';
import { DeskEntityListSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/saved-replies/')({
  component: PageComponent,
  pendingComponent: DeskEntityListSkeleton,
});
