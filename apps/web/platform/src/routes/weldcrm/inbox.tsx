import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/inbox/page';
import { CrmInboxSkeleton } from '@/app/weldcrm/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldcrm/inbox')({
  staticData: { breadcrumb: { labelKey: 'inbox' } },
  component: PageComponent,
  pendingComponent: CrmInboxSkeleton,
});
