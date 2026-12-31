import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/rounds/page';
import { StashPickingSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/rounds/$roundId/')({
  staticData: { breadcrumb: { labelKey: 'stashPicking' } },
  component: PageComponent,
  pendingComponent: StashPickingSkeleton,
});
