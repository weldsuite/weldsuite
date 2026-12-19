import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/scheduling/page';
import { CalendarBookingPagesSkeleton } from '@/app/weldcalendar/skeletons';

export const Route = createFileRoute('/weldcalendar/scheduling/')({
  component: PageComponent,
  pendingComponent: CalendarBookingPagesSkeleton,
});
