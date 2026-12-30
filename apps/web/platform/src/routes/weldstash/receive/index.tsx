import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/receive/page';
import { StashPickingSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/receive/')({
  staticData: { breadcrumb: { labelKey: 'stashReceive' } },
  component: PageComponent,
  pendingComponent: StashPickingSkeleton,
});
