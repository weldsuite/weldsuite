import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/security/findings/page';
import '@/lib/breadcrumbs/types';
import { MergeFindingsSkeleton } from '@/app/weldmerge/skeletons';

export const Route = createFileRoute('/weldmerge/security/findings/')({
  staticData: { breadcrumb: { labelKey: 'findings' } },
  component: PageComponent,
  pendingComponent: MergeFindingsSkeleton,
});
