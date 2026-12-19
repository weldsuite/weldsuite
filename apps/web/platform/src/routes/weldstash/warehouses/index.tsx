import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/warehouses/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/warehouses/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
