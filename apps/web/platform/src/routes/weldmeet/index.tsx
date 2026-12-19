import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/new/page';
import { MeetNewMeetingSkeleton } from '@/app/weldmeet/skeletons';

export const Route = createFileRoute('/weldmeet/')({
  component: PageComponent,
  pendingComponent: MeetNewMeetingSkeleton,
});
