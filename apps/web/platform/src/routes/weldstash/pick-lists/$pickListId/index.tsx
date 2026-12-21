import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/pick-lists/[pickListId]/page';
import { StashPickingSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/pick-lists/$pickListId/')({
  component: PageComponent,
  pendingComponent: StashPickingSkeleton,
});
