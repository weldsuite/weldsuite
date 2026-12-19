import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/sequences/[id]/edit/page';
import '@/lib/breadcrumbs/types';
import { CrmSequenceEditorSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/sequences/$id/edit/')({
  staticData: { breadcrumb: { labelKey: 'edit' } },
  component: PageComponent,
  pendingComponent: CrmSequenceEditorSkeleton,
});
