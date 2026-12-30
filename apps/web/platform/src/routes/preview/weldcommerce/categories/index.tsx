import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/categories/page';

export const Route = createFileRoute('/preview/weldcommerce/categories/')({
  staticData: { breadcrumb: { labelKey: 'shopCategories' } },
  component: PageComponent,
});
