import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldcommerce/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
