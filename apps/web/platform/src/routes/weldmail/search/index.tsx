import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/search/page';
import { MailSearchSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/search/')({
  component: PageComponent,
  pendingComponent: MailSearchSkeleton,
});
