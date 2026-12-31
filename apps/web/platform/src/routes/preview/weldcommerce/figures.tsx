import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/analytics/figures-page';

export const Route = createFileRoute('/preview/weldcommerce/figures')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
