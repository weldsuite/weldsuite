import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmeet/people/page';
import { EntityGridSkeleton } from '@/components/entity-grid/components/grid-skeleton';

export const Route = createFileRoute('/weldmeet/people/')({
  component: PageComponent,
  pendingComponent: EntityGridSkeleton,
});
