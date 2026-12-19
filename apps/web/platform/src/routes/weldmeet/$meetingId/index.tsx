import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/$meetingId/page';
import { MeetingIntelligenceSkeleton } from '@/app/weldmeet/skeletons';

export const Route = createFileRoute('/weldmeet/$meetingId/')({
  component: PageComponent,
  pendingComponent: MeetingIntelligenceSkeleton,
});
