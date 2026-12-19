import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/scheduling/new/page';
import { CalendarBookingEditorSkeleton } from '@/app/weldcalendar/skeletons';

export const Route = createFileRoute('/weldcalendar/scheduling/new/')({
  component: PageComponent,
  pendingComponent: CalendarBookingEditorSkeleton,
});
