import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/scheduling/[id]/page';
import { CalendarBookingPreviewSkeleton } from '@/app/weldcalendar/skeletons';

export const Route = createFileRoute('/weldcalendar/scheduling/$id/')({
  component: PageComponent,
  pendingComponent: CalendarBookingPreviewSkeleton,
});
