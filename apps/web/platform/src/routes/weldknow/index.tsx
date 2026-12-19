import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/page';
import { WeldKnowPageSkeleton } from '@/app/weldknow/skeletons';

export const Route = createFileRoute('/weldknow/')({
  component: PageComponent,
  pendingComponent: WeldKnowPageSkeleton,
});
