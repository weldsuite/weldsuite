import { createFileRoute } from '@tanstack/react-router';
import { InboxPage } from '@/app/welddesk/inbox/inbox-page';
import { DeskInboxSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/inbox/')({
  component: InboxIndexPage,
  pendingComponent: DeskInboxSkeleton,
});

function InboxIndexPage() {
  return <InboxPage />;
}
