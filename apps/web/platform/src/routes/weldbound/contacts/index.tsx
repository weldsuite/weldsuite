import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/contacts/page';
import '@/lib/breadcrumbs/types';
import { BoundContactsSkeleton } from '@/app/weldbound/skeletons';

export const Route = createFileRoute('/weldbound/contacts/')({
  staticData: { breadcrumb: { labelKey: 'contacts' } },
  component: PageComponent,
  pendingComponent: BoundContactsSkeleton,
});
