import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/prospects/page';
import '@/lib/breadcrumbs/types';
import { ReachProspectsSkeleton } from '@/app/weldreach/skeletons';

export const Route = createFileRoute('/weldreach/prospects/')({
  staticData: { breadcrumb: { labelKey: 'prospects' } },
  component: PageComponent,
  pendingComponent: ReachProspectsSkeleton,
});
