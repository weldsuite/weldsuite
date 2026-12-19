import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/scheduling/[id]/view-page';
import { CalendarBookingViewSkeleton } from '@/app/weldcalendar/skeletons';

export const Route = createFileRoute('/weldcalendar/scheduling/$id/view/')({
  component: PageComponent,
  pendingComponent: CalendarBookingViewSkeleton,
});
