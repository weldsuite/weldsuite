import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcalendar/scheduling/[id]/edit-page';
import { CalendarBookingEditorSkeleton } from '@/app/weldcalendar/skeletons';

export const Route = createFileRoute('/weldcalendar/scheduling/$id/edit/')({
  component: PageComponent,
  pendingComponent: CalendarBookingEditorSkeleton,
});
