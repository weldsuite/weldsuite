import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/counts/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/counts/')({
  staticData: { breadcrumb: { labelKey: 'stashCounting' } },
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
