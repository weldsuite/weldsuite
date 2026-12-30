import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/packing/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/packing/')({
  staticData: { breadcrumb: { labelKey: 'stashPacking' } },
  component: PageComponent,
  pendingComponent: StashListSkeleton,
});
