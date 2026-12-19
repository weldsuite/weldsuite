import { createFileRoute } from '@tanstack/react-router';
import { InboxPage } from '@/app/welddesk/inbox/inbox-page';
import { DeskInboxConversationSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/inbox/phone/$conversationId/')({
  component: PhoneInboxConversationPage,
  pendingComponent: DeskInboxConversationSkeleton,
});

function PhoneInboxConversationPage() {
  const { conversationId } = Route.useParams();
  return <InboxPage conversationId={conversationId} channel="phone" />;
}
