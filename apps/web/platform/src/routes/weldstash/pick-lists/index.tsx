import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/pick-lists/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/pick-lists/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
