import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/shipments/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/shipments/')({
  staticData: { breadcrumb: { labelKey: 'stashShipments' } },
  component: inStashSection(PageComponent, 'shipping', 'sent'),
  pendingComponent: StashListSkeleton,
});
