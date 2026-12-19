import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/shipments/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/shipments/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
