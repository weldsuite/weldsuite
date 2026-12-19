import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/ai/smart-reply/page';
import { MailSmartReplySkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/ai/smart-reply/')({
  component: PageComponent,
  pendingComponent: MailSmartReplySkeleton,
});
