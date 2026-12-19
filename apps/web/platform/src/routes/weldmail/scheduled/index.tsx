import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/scheduled/page';
import { MailScheduledSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/scheduled/')({
  component: PageComponent,
  pendingComponent: MailScheduledSkeleton,
});
