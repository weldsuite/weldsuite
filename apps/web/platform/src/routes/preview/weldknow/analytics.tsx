import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldknow/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
