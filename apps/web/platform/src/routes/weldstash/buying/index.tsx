import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/buying/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/buying/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
