import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/pick-lists/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/pick-lists/')({
  staticData: { breadcrumb: { labelKey: 'stashPickLists' } },
  component: inStashSection(PageComponent, 'shipping', 'pickLists'),
  pendingComponent: StashListSkeleton,
});
