import { createFileRoute } from '@tanstack/react-router';
import { InboxPage } from '@/app/welddesk/inbox/inbox-page';
import { DeskInboxSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/inbox/email/')({
  component: EmailInboxIndexPage,
  pendingComponent: DeskInboxSkeleton,
});

function EmailInboxIndexPage() {
  return <InboxPage channel="email" />;
}
