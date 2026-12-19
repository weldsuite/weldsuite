import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/announcements/page';
import { DeskEntityListSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/help-center/announcements/')({
  component: PageComponent,
  pendingComponent: DeskEntityListSkeleton,
});
