import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/stock/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/stock/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
