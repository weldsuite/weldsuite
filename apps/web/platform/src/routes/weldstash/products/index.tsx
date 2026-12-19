import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/products/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/products/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
