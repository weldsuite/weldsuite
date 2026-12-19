import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldcrm/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
