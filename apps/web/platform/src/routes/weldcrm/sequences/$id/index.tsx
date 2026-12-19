import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/sequences/[id]/page';
import { CrmSequenceEditorSkeleton } from '@/app/weldcrm/skeletons';

export const Route = createFileRoute('/weldcrm/sequences/$id/')({
  component: PageComponent,
  pendingComponent: CrmSequenceEditorSkeleton,
});
