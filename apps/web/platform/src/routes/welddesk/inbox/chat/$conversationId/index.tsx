import { createFileRoute } from '@tanstack/react-router';
import { InboxPage } from '@/app/welddesk/inbox/inbox-page';
import { DeskInboxConversationSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/inbox/chat/$conversationId/')({
  component: ChatInboxConversationPage,
  pendingComponent: DeskInboxConversationSkeleton,
});

function ChatInboxConversationPage() {
  const { conversationId } = Route.useParams();
  return <InboxPage conversationId={conversationId} channel="messenger" />;
}
