import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/imports/page';
import '@/lib/breadcrumbs/types';
import { BoundImportsSkeleton } from '@/app/weldbound/skeletons';

export const Route = createFileRoute('/weldbound/imports/')({
  staticData: { breadcrumb: { labelKey: 'imports' } },
  component: PageComponent,
  pendingComponent: BoundImportsSkeleton,
});
