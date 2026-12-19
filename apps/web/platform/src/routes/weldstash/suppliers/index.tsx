import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/suppliers/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/suppliers/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
