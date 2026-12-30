import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/products/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/products/')({
  staticData: { breadcrumb: { labelKey: 'stashProducts' } },
  component: inStashSection(PageComponent, 'stock', 'products'),
  pendingComponent: StashListSkeleton,
});
