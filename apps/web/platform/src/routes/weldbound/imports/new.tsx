import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/import-new/page';
import '@/lib/breadcrumbs/types';
import { BoundImportNewSkeleton } from '@/app/weldbound/skeletons';

export const Route = createFileRoute('/weldbound/imports/new')({
  staticData: { breadcrumb: { labelKey: 'new' } },
  component: PageComponent,
  pendingComponent: BoundImportNewSkeleton,
});
