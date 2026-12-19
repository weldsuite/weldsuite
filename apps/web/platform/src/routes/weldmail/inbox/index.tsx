import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/inbox/page';
import { MailInboxSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/inbox/')({
  component: PageComponent,
  pendingComponent: MailInboxSkeleton,
});
