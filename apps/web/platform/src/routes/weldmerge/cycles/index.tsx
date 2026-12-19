import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/cycles/page';
import '@/lib/breadcrumbs/types';
import { MergeCyclesSkeleton } from '@/app/weldmerge/skeletons';

export const Route = createFileRoute('/weldmerge/cycles/')({
  staticData: { breadcrumb: { labelKey: 'cycles' } },
  component: PageComponent,
  pendingComponent: MergeCyclesSkeleton,
});
