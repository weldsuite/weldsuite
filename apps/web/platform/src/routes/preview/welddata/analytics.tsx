import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddata/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/welddata/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
