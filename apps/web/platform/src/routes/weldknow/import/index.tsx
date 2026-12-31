import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/import/page';
import { WeldKnowListSkeleton } from '@/app/weldknow/skeletons';

export const Route = createFileRoute('/weldknow/import/')({
  component: PageComponent,
  pendingComponent: WeldKnowListSkeleton,
});
