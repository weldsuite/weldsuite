import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/mailboxes/page';
import '@/lib/breadcrumbs/types';
import { ReachMailboxesSkeleton } from '@/app/weldreach/skeletons';

export const Route = createFileRoute('/weldreach/mailboxes/')({
  staticData: { breadcrumb: { labelKey: 'mailboxesAndDomains' } },
  component: PageComponent,
  pendingComponent: ReachMailboxesSkeleton,
});
