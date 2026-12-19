import { createFileRoute } from '@tanstack/react-router';
import { InboxPage } from '@/app/welddesk/inbox/inbox-page';
import { DeskInboxConversationSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/inbox/email/$conversationId/')({
  component: EmailInboxConversationPage,
  pendingComponent: DeskInboxConversationSkeleton,
});

function EmailInboxConversationPage() {
  const { conversationId } = Route.useParams();
  return <InboxPage conversationId={conversationId} channel="email" />;
}
