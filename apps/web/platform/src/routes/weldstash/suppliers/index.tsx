import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/suppliers/page';
import { StashListSkeleton } from '@/app/weldstash/skeletons';

export const Route = createFileRoute('/weldstash/suppliers/')({
  staticData: { breadcrumb: { labelKey: 'stashSuppliers' } },
  component: inStashSection(PageComponent, 'buying', 'suppliers'),
  pendingComponent: StashListSkeleton,
});
