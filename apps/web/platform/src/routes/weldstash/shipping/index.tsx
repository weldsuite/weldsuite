import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/shipping/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/shipping/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
