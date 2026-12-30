import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/done/page';
import { WeldKnowListSkeleton } from '@/app/weldknow/skeletons';

export const Route = createFileRoute('/weldknow/done/')({
  component: PageComponent,
  pendingComponent: WeldKnowListSkeleton,
});
