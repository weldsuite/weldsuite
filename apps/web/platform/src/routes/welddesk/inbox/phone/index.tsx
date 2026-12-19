import { createFileRoute } from '@tanstack/react-router';
import { InboxPage } from '@/app/welddesk/inbox/inbox-page';
import { DeskInboxSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/inbox/phone/')({
  component: PhoneInboxIndexPage,
  pendingComponent: DeskInboxSkeleton,
});

function PhoneInboxIndexPage() {
  return <InboxPage channel="phone" />;
}
