import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/upcoming/page';
import { MeetMeetingListSkeleton } from '@/app/weldmeet/skeletons';

export const Route = createFileRoute('/weldmeet/upcoming/')({
  component: PageComponent,
  pendingComponent: MeetMeetingListSkeleton,
});
