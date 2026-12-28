import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/analytics/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldreach/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
});
