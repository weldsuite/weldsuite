import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/calendar/page';
import { SocialCalendarSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/calendar/')({
  component: PageComponent,
  pendingComponent: SocialCalendarSkeleton,
});
