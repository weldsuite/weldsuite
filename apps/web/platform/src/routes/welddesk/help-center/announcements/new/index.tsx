import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/announcements/new/page';
import { DeskAnnouncementFormSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/help-center/announcements/new/')({
  component: PageComponent,
  pendingComponent: DeskAnnouncementFormSkeleton,
});
