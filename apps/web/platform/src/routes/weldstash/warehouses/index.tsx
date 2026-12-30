import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/warehouses/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/warehouses/')({
  staticData: { breadcrumb: { labelKey: 'stashWarehouses' } },
  component: inStashSection(PageComponent, 'warehouse', 'warehouses'),
  pendingComponent: StashListSkeleton,
});
