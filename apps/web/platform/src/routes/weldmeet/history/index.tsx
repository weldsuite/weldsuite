import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/history/page';
import { MeetMeetingListSkeleton } from '@/app/weldmeet/skeletons';

export const Route = createFileRoute('/weldmeet/history/')({
  component: PageComponent,
  pendingComponent: MeetMeetingListSkeleton,
});
