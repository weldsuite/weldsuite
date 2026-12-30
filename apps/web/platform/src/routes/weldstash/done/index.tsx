import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/done/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/done/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
