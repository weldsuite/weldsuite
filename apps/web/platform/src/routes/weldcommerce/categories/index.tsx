import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/categories/page';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';

export const Route = createFileRoute('/weldcommerce/categories/')({
  staticData: { breadcrumb: { labelKey: 'shopCategories' } },
  component: PageComponent,
  pendingComponent: CommerceListSkeleton,
});
