import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/sequences/page';
import '@/lib/breadcrumbs/types';
import { CrmSequencesSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/sequences/')({
  staticData: { breadcrumb: { labelKey: 'sequences' } },
  component: PageComponent,
  pendingComponent: CrmSequencesSkeleton,
});
