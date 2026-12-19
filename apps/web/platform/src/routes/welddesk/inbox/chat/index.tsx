import { createFileRoute } from '@tanstack/react-router';
import { InboxPage } from '@/app/welddesk/inbox/inbox-page';
import { DeskInboxSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/inbox/chat/')({
  component: ChatInboxIndexPage,
  pendingComponent: DeskInboxSkeleton,
});

function ChatInboxIndexPage() {
  return <InboxPage channel="messenger" />;
}
