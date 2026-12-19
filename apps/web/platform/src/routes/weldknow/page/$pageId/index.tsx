import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/page/page';
import { WeldKnowPageSkeleton } from '@/app/weldknow/skeletons';

export const Route = createFileRoute('/weldknow/page/$pageId/')({
  component: PageComponent,
  pendingComponent: WeldKnowPageSkeleton,
});
