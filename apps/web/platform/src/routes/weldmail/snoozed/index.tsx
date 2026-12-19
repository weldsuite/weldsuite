import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/snoozed/page';
import { MailInboxSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/snoozed/')({
  component: PageComponent,
  pendingComponent: MailInboxSkeleton,
});
