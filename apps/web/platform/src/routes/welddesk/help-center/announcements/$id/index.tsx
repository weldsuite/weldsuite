import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/announcements/[id]/page';
import { DeskAnnouncementFormSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/help-center/announcements/$id/')({
  component: PageComponent,
  pendingComponent: DeskAnnouncementFormSkeleton,
});
