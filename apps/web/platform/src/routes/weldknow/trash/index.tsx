import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/trash/page';
import { WeldKnowTrashSkeleton } from '@/app/weldknow/skeletons';

export const Route = createFileRoute('/weldknow/trash/')({
  component: PageComponent,
  pendingComponent: WeldKnowTrashSkeleton,
});
