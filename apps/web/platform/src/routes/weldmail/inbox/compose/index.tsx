import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/inbox/compose/page';
import { MailInboxComposeSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/inbox/compose/')({
  component: PageComponent,
  pendingComponent: MailInboxComposeSkeleton,
});
