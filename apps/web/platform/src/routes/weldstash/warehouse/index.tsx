import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/warehouse/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/warehouse/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
