import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/domains/page';
import { MailDomainsSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/domains/')({
  component: PageComponent,
  pendingComponent: MailDomainsSkeleton,
});
