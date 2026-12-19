import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/page';
import { CalendarMonthSkeleton } from '@/app/weldcalendar/skeletons';

export const Route = createFileRoute('/weldcalendar/')({
  component: PageComponent,
  pendingComponent: CalendarMonthSkeleton,
});
