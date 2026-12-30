import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/questions/page';
import { WeldKnowPageSkeleton } from '@/app/weldknow/skeletons';

export const Route = createFileRoute('/weldknow/questions/')({
  component: PageComponent,
  pendingComponent: WeldKnowPageSkeleton,
});
