import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/$meetingId/room/page';
import { MeetRoomSkeleton } from '@/app/weldmeet/skeletons';

export const Route = createFileRoute('/weldmeet/$meetingId/room')({
  component: PageComponent,
  pendingComponent: MeetRoomSkeleton,
});
