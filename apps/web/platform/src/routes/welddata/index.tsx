import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddata/page';
import '@/lib/breadcrumbs/types';
import { DataFindLeadsSkeleton } from '@/app/welddata/skeletons';

export const Route = createFileRoute('/welddata/')({
  staticData: { breadcrumb: { labelKey: 'findLeads' } },
  component: PageComponent,
  pendingComponent: DataFindLeadsSkeleton,
});
