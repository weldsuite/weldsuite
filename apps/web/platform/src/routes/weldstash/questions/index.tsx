import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/questions/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/questions/')({
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
